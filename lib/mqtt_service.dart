import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:mqtt_client/mqtt_client.dart';
import 'package:mqtt_client/mqtt_server_client.dart';
import 'package:shared_preferences/shared_preferences.dart';

enum MqttTransport { wss, ws, mqttTls, mqtt }

class MqttConnectionConfig {
  const MqttConnectionConfig({
    this.host = MQTTService.defaultBrokerHost,
    this.port = MQTTService.defaultWssPort,
    this.transport = MqttTransport.wss,
    this.path = '/mqtt',
    this.username = '',
    this.password = '',
    this.clientId = '',
  });

  final String host;
  final int port;
  final MqttTransport transport;
  final String path;
  final String username;
  final String password;
  final String clientId;
}

class MQTTService with ChangeNotifier {
  static const String defaultBrokerHost =
      'sf1d606c.ala.asia-southeast1.emqxsl.com';
  static const int defaultWssPort = 8084;
  static const String esp32ClientId = 'ESP32_Smartlock_Mefby';
  static const String _securePasswordKey = 'mqtt_password';
  static const FlutterSecureStorage _secureStorage = FlutterSecureStorage();

  MqttServerClient? _client;
  MqttServerClient? _listeningClient;
  StreamSubscription<List<MqttReceivedMessage<MqttMessage?>>>?
      _updatesSubscription;
  bool _isConnecting = false;
  bool _isConnected = false;
  bool _isDeviceOnline = false; // Status ESP32
  bool _hasSubscribedInitial = false;
  bool _configurationLoaded = false;
  bool _hasSavedConfiguration = false;
  MqttConnectionConfig _configuration = const MqttConnectionConfig();
  MqttConnectionConfig? _activeConfiguration;

  String _activeClientId = generateClientId();
  String _statusPower = "OFF";
  String? _statusLock;
  String _statusAlarm = "OFF";
  String _statusCall = "OFF";
  String _statusSeat = "OFF";
  String _statusFuel = "OFF";
  String _statusStarter = "OFF";
  String? _lastError;
  double? _espLatitude;
  double? _espLongitude;
  double? _espDailyTripKm;

  bool get isConnected => _isConnected;
  bool get isConnecting => _isConnecting;
  bool get isDeviceOnline => _isDeviceOnline;
  String get activeClientId => _activeClientId;
  MqttConnectionConfig get _displayConfiguration =>
      _isConnected && _activeConfiguration != null
          ? _activeConfiguration!
          : _configuration;
  String get brokerDisplay =>
      '${_displayConfiguration.host}:${_displayConfiguration.port}';
  String get protocolDisplay => switch (_displayConfiguration.transport) {
        MqttTransport.wss => 'MQTT over WSS',
        MqttTransport.ws => 'MQTT over WS',
        MqttTransport.mqttTls => 'MQTT over TLS',
        MqttTransport.mqtt => 'MQTT TCP',
      };
  String? get lastConnectionError => _lastError;
  bool get hasSavedConfiguration => _hasSavedConfiguration;
  MqttConnectionConfig get configuration => _configuration;
  String get statusPower => _statusPower;
  String? get statusLock => _statusLock;
  String get statusAlarm => _statusAlarm;
  String get statusCall => _statusCall;
  String get statusSeat => _statusSeat;
  String get statusFuel => _statusFuel;
  String get statusStarter => _statusStarter;
  String? get lastError => _lastError;
  double? get espLatitude => _espLatitude;
  double? get espLongitude => _espLongitude;
  double? get espDailyTripKm => _espDailyTripKm;

  Timer? _heartbeatTimer;

  static String generateClientId() {
    final int ts = DateTime.now().millisecondsSinceEpoch;
    final int rand = math.Random().nextInt(9000) + 1000;
    return 'flutter_mefby_${ts}_$rand';
  }

  Future<void> loadConfiguration() async {
    if (_configurationLoaded) return;

    final prefs = await SharedPreferences.getInstance();
    final transportName = prefs.getString('mqtt_transport');
    final transport = MqttTransport.values.firstWhere(
      (value) => value.name == transportName,
      orElse: () => MqttTransport.wss,
    );
    _configuration = MqttConnectionConfig(
      host: prefs.getString('mqtt_host') ?? defaultBrokerHost,
      port: prefs.getInt('mqtt_port') ?? defaultWssPort,
      transport: transport,
      path: prefs.getString('mqtt_path') ?? '/mqtt',
      username: prefs.getString('mqtt_username') ?? '',
      password: await _secureStorage.read(key: _securePasswordKey) ?? '',
      clientId: prefs.getString('mqtt_client_id') ?? '',
    );
    _hasSavedConfiguration = prefs.getBool('mqtt_configured') ?? false;
    _configurationLoaded = true;
    notifyListeners();
  }

  void _detachClientCallbacks(MqttServerClient? client) {
    if (client == null) return;
    client.onConnected = null;
    client.onDisconnected = null;
    client.onAutoReconnect = null;
    client.onAutoReconnected = null;
  }

  void _attachUpdatesListener(MqttServerClient? client) {
    if (client == null) return;
    if (identical(_listeningClient, client) && _updatesSubscription != null) {
      return;
    }
    final updates = client.updates;
    if (updates == null) return;
    _updatesSubscription?.cancel();
    _updatesSubscription = updates.listen(_handleUpdates);
    _listeningClient = client;
  }

  void _subscribeAllTopics(MqttServerClient? client) {
    if (client == null ||
        client.connectionStatus?.state != MqttConnectionState.connected) {
      return;
    }
    client.subscribe('iot/status/device', MqttQos.atLeastOnce);
    client.subscribe('iot/status/power', MqttQos.atLeastOnce);
    client.subscribe('iot/status/lock', MqttQos.atLeastOnce);
    client.subscribe('iot/status/alarm', MqttQos.atLeastOnce);
    client.subscribe('iot/status/call', MqttQos.atLeastOnce);
    client.subscribe('iot/status/seat', MqttQos.atLeastOnce);
    client.subscribe('iot/status/fuel', MqttQos.atLeastOnce);
    client.subscribe('iot/status/starter', MqttQos.atLeastOnce);
    client.subscribe('iot/gps', MqttQos.atLeastOnce);
    client.subscribe('iot/location', MqttQos.atLeastOnce);
    client.subscribe('iot/status/gps', MqttQos.atLeastOnce);
    client.subscribe('iot/trip', MqttQos.atLeastOnce);
    client.subscribe('iot/status/trip', MqttQos.atLeastOnce);
    _hasSubscribedInitial = true;
  }

  void _handleUpdates(List<MqttReceivedMessage<MqttMessage?>>? messages) {
    if (messages == null || messages.isEmpty) return;

    for (final msg in messages) {
      final payloadMessage = msg.payload;
      if (payloadMessage is! MqttPublishMessage) continue;

      final String payload = MqttPublishPayload.bytesToStringAsString(
        payloadMessage.payload.message,
      );
      final String topic = msg.topic;
      final String trimmedPayload = payload.trim();
      final String normalizedPayload = trimmedPayload.toUpperCase();

      if (topic == 'iot/status/power') {
        _statusPower = trimmedPayload;
        _saveLastStatus('lastStatus', _statusPower);
      } else if (topic == 'iot/status/lock') {
        _statusLock = normalizedPayload;
      } else if (topic == 'iot/status/alarm') {
        _statusAlarm = trimmedPayload;
      } else if (topic == 'iot/status/call') {
        _statusCall = trimmedPayload;
      } else if (topic == 'iot/status/seat') {
        _statusSeat = trimmedPayload;
      } else if (topic == 'iot/status/fuel') {
        _statusFuel = trimmedPayload;
      } else if (topic == 'iot/status/starter') {
        _statusStarter = trimmedPayload;
      }

      // Logika untuk status online/offline device ESP32
      if (topic == 'iot/status/device') {
        if (normalizedPayload == 'ONLINE') {
          _isDeviceOnline = true;
          _heartbeatTimer?.cancel();
          _heartbeatTimer = Timer(const Duration(seconds: 15), () {
            _isDeviceOnline = false;
            notifyListeners();
          });
        } else if (normalizedPayload == 'OFFLINE') {
          _heartbeatTimer?.cancel();
          _isDeviceOnline = false;
        }
      }

      // Real-time koordinat GPS dari ESP32
      if (topic == 'iot/gps' ||
          topic == 'iot/location' ||
          topic == 'iot/status/gps') {
        _parseEspCoordinates(payload);
      }

      // Real-time Daily Trip (km) dari ESP32
      if (topic == 'iot/trip' || topic == 'iot/status/trip') {
        _parseEspDailyTrip(payload);
      }
    }

    notifyListeners();
  }

  Future<void> saveConfiguration(MqttConnectionConfig configuration) async {
    await loadConfiguration();
    final savedConfiguration = MqttConnectionConfig(
      host: configuration.host.trim(),
      port: configuration.port,
      transport: configuration.transport,
      path: configuration.path.trim(),
      username: configuration.username.trim(),
      password: configuration.password,
      clientId: configuration.clientId.trim(),
    );
    if (savedConfiguration.password.isEmpty) {
      await _secureStorage.delete(key: _securePasswordKey);
    } else {
      await _secureStorage.write(
        key: _securePasswordKey,
        value: savedConfiguration.password,
      );
    }

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('mqtt_host', savedConfiguration.host);
    await prefs.setInt('mqtt_port', savedConfiguration.port);
    await prefs.setString(
      'mqtt_transport',
      savedConfiguration.transport.name,
    );
    await prefs.setString('mqtt_path', savedConfiguration.path);
    await prefs.setString('mqtt_username', savedConfiguration.username);
    await prefs.setString('mqtt_client_id', savedConfiguration.clientId);
    await prefs.setBool('mqtt_configured', true);
    _configuration = savedConfiguration;
    _hasSavedConfiguration = true;
    notifyListeners();
  }

  Future<bool> connect({MqttConnectionConfig? configuration}) async {
    if (_isConnecting) return false;
    _isConnecting = true;
    _lastError = null;
    _isConnected = false;
    notifyListeners();

    var config = configuration ?? _configuration;
    try {
      await _loadLastStatus();
      await loadConfiguration();
      config = configuration ?? _configuration;
      _validateConfiguration(config);
      await saveConfiguration(config);
      await _updatesSubscription?.cancel();
      _updatesSubscription = null;
      _listeningClient = null;
      _hasSubscribedInitial = false;

      final previousClient = _client;
      _detachClientCallbacks(previousClient);
      previousClient?.disconnect();
      _client = null;

      final resolvedClientId = (config.clientId.trim().isEmpty ||
              config.clientId.trim() == esp32ClientId)
          ? generateClientId()
          : config.clientId.trim();
      _activeClientId = resolvedClientId;

      final isWebSocket = config.transport == MqttTransport.wss ||
          config.transport == MqttTransport.ws;
      final scheme = config.transport == MqttTransport.wss ? 'wss' : 'ws';
      final normalizedPath = config.path.startsWith('/')
          ? config.path.trim()
          : '/${config.path.trim()}';
      final server = isWebSocket
          ? '$scheme://${config.host.trim()}$normalizedPath'
          : config.host.trim();
      final client = MqttServerClient.withPort(
        server,
        resolvedClientId,
        config.port,
      );
      client.useWebSocket = isWebSocket;
      if (isWebSocket) {
        client.websocketProtocols =
            MqttClientConstants.protocolsSingleDefault;
      }
      client.secure = config.transport == MqttTransport.mqttTls;
      client.logging(on: false);
      client.setProtocolV311();
      client.keepAlivePeriod = 20;
      client.connectTimeoutPeriod = 15000;
      client.autoReconnect = true;
      client.resubscribeOnAutoReconnect = true;

      client.onConnected = onConnected;
      client.onDisconnected = onDisconnected;
      client.onAutoReconnect = onAutoReconnect;
      client.onAutoReconnected = onAutoReconnected;

      final connMess = MqttConnectMessage()
          .withClientIdentifier(resolvedClientId)
          .keepAliveFor(20)
          .startClean();

      client.connectionMessage = connMess;

      _client = client;

      if (config.username.trim().isEmpty && config.password.isEmpty) {
        await client.connect();
      } else {
        await client.connect(config.username.trim(), config.password);
      }

      final status = client.connectionStatus;
      if (status?.state != MqttConnectionState.connected) {
        _lastError =
            'Connection failed: state=${status?.state}, '
            'returnCode=${status?.returnCode}';
        debugPrint('[MQTTService] $_lastError');
        disconnect();
        return false;
      }

      _attachUpdatesListener(client);
      if (!_hasSubscribedInitial) {
        _subscribeAllTopics(client);
      }
      return true;
    } catch (error, stackTrace) {
      final safeError = _sanitizeError(
        '${error.runtimeType}: $error',
        config.username,
        config.password,
      );
      final safeStackTrace = _sanitizeError(
        stackTrace.toString(),
        config.username,
        config.password,
      );
      _lastError =
          'MQTT connect error ($safeError; '
          'state=${_client?.connectionStatus?.state}, '
          'returnCode=${_client?.connectionStatus?.returnCode})';
      debugPrint('[MQTTService] $_lastError\n$safeStackTrace');
      _resetDisconnectedState();
      return false;
    } finally {
      _isConnecting = false;
      notifyListeners();
    }
  }

  void _validateConfiguration(MqttConnectionConfig config) {
    final host = config.host.trim();
    final parsedHost = Uri.tryParse('https://$host');
    if (host.isEmpty ||
        parsedHost == null ||
        parsedHost.host.isEmpty ||
        (parsedHost.path.isNotEmpty && parsedHost.path != '/') ||
        parsedHost.userInfo.isNotEmpty ||
        parsedHost.hasQuery ||
        parsedHost.hasFragment ||
        parsedHost.hasPort) {
      throw const FormatException(
        'Broker host must be a hostname or IP address without scheme or port',
      );
    }
    if (config.port < 1 || config.port > 65535) {
      throw const FormatException('Port must be between 1 and 65535');
    }
    if (config.transport == MqttTransport.wss ||
        config.transport == MqttTransport.ws) {
      if (config.path.trim().isEmpty) {
        throw const FormatException('WebSocket path cannot be empty');
      }
    }
  }

  void _resetDisconnectedState() {
    _heartbeatTimer?.cancel();
    _updatesSubscription?.cancel();
    _updatesSubscription = null;
    _listeningClient = null;
    _hasSubscribedInitial = false;
    final client = _client;
    _detachClientCallbacks(client);
    try {
      client?.disconnect();
    } catch (_) {}
    _client = null;
    _isConnected = false;
    _activeConfiguration = null;
    _isDeviceOnline = false;
    notifyListeners();
  }

  String _sanitizeError(String message, String username, String password) {
    var sanitized = message;
    for (final secret in [username, password]) {
      if (secret.isNotEmpty) {
        sanitized = sanitized.replaceAll(secret, '[REDACTED]');
      }
    }
    return sanitized;
  }

  Future<void> _loadLastStatus() async {
    final prefs = await SharedPreferences.getInstance();
    _statusPower = prefs.getString('lastStatus') ?? "OFF";
    notifyListeners();
  }

  Future<void> _saveLastStatus(String key, String value) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, value);
  }

  void disconnect() {
    _resetDisconnectedState();
  }

  bool publish(String topic, String message) {
    if (_client?.connectionStatus?.state == MqttConnectionState.connected) {
      final builder = MqttClientPayloadBuilder();
      builder.addString(message);
      _client?.publishMessage(topic, MqttQos.atLeastOnce, builder.payload!);
      return true;
    }
    return false;
  }

  bool triggerCallMode() {
    return publish('iot/call', 'TRIGGER');
  }

  bool setLockState(bool locked) {
    return publish('iot/lock', locked ? 'LOCKED' : 'UNLOCK');
  }

  void _parseEspCoordinates(String payload) {
    final trimmed = payload.trim();
    if (trimmed.isEmpty) return;
    try {
      if (trimmed.startsWith('{')) {
        final decoded = jsonDecode(trimmed);
        if (decoded is Map) {
          final rawLat = decoded['lat'] ?? decoded['latitude'];
          final rawLng = decoded['lng'] ?? decoded['lon'] ?? decoded['longitude'];
          final parsedLat = rawLat is num
              ? rawLat.toDouble()
              : double.tryParse(rawLat?.toString() ?? '');
          final parsedLng = rawLng is num
              ? rawLng.toDouble()
              : double.tryParse(rawLng?.toString() ?? '');
          if (parsedLat != null && parsedLng != null) {
            _espLatitude = parsedLat;
            _espLongitude = parsedLng;
            return;
          }
        }
      }
      final matches = RegExp(r'-?\d+(?:\.\d+)?').allMatches(trimmed).toList();
      if (matches.length >= 2) {
        final parsedLat = double.tryParse(matches[0].group(0) ?? '');
        final parsedLng = double.tryParse(matches[1].group(0) ?? '');
        if (parsedLat != null &&
            parsedLng != null &&
            parsedLat.abs() <= 90 &&
            parsedLng.abs() <= 180) {
          _espLatitude = parsedLat;
          _espLongitude = parsedLng;
        }
      }
    } catch (_) {
      // Abaikan payload GPS yang tidak valid
    }
  }

  void _parseEspDailyTrip(String payload) {
    final trimmed = payload.trim();
    if (trimmed.isEmpty) return;
    try {
      if (trimmed.startsWith('{')) {
        final decoded = jsonDecode(trimmed);
        if (decoded is Map) {
          final rawTrip =
              decoded['trip'] ?? decoded['dailyTrip'] ?? decoded['km'];
          final parsed = rawTrip is num
              ? rawTrip.toDouble()
              : double.tryParse(rawTrip?.toString() ?? '');
          if (parsed != null && parsed >= 0) {
            _espDailyTripKm = parsed;
            return;
          }
        }
      }
      final match = RegExp(r'\d+(?:\.\d+)?').firstMatch(trimmed);
      if (match != null) {
        final parsed = double.tryParse(match.group(0) ?? '');
        if (parsed != null && parsed >= 0) {
          _espDailyTripKm = parsed;
        }
      }
    } catch (_) {
      // Abaikan payload trip yang tidak valid
    }
  }

  void onAutoReconnect() {
    _isConnected = false;
    _isDeviceOnline = false;
    _heartbeatTimer?.cancel();
    notifyListeners();
  }

  void onAutoReconnected() {
    _isConnected = true;
    _lastError = null;
    _attachUpdatesListener(_client);
    if (!_hasSubscribedInitial) {
      _subscribeAllTopics(_client);
    }
    notifyListeners();
  }

  void onConnected() {
    _isConnected = true;
    _lastError = null;
    _activeConfiguration = _configuration;
    _attachUpdatesListener(_client);
    if (!_hasSubscribedInitial) {
      _subscribeAllTopics(_client);
    }
    notifyListeners();
  }

  void onDisconnected() {
    _heartbeatTimer?.cancel();
    _isConnected = false;
    _isDeviceOnline = false;
    notifyListeners();
  }

  @override
  void dispose() {
    _heartbeatTimer?.cancel();
    _updatesSubscription?.cancel();
    _updatesSubscription = null;
    _listeningClient = null;
    _detachClientCallbacks(_client);
    _client?.disconnect();
    _client = null;
    super.dispose();
  }
}
