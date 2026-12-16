import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:mapbox_maps_flutter/mapbox_maps_flutter.dart' as mapbox;

import 'mqtt_service.dart';

class MqttSetupPage extends StatefulWidget {
  const MqttSetupPage({
    required this.service,
    required this.onConnected,
    this.onMapboxTokenChanged,
    super.key,
  });

  final MQTTService service;
  final VoidCallback onConnected;
  final ValueChanged<String>? onMapboxTokenChanged;

  @override
  State<MqttSetupPage> createState() => _MqttSetupPageState();
}

class _MqttSetupPageState extends State<MqttSetupPage> {
  static const _mapboxStorageKey = 'mapbox_public_token';
  static const _secureStorage = FlutterSecureStorage();

  final _formKey = GlobalKey<FormState>();
  final _hostController = TextEditingController();
  final _portController = TextEditingController();
  final _pathController = TextEditingController();
  final _usernameController = TextEditingController();
  final _passwordController = TextEditingController();
  final _clientIdController = TextEditingController();
  final _mapboxTokenController = TextEditingController();

  MqttTransport _transport = MqttTransport.wss;
  bool _isLoading = true;
  bool _isSaving = false;
  bool _showPassword = false;
  String? _configurationError;

  @override
  void initState() {
    super.initState();
    _loadConfiguration();
  }

  @override
  void dispose() {
    _hostController.dispose();
    _portController.dispose();
    _pathController.dispose();
    _usernameController.dispose();
    _passwordController.dispose();
    _clientIdController.dispose();
    _mapboxTokenController.dispose();
    super.dispose();
  }

  Future<void> _loadConfiguration() async {
    try {
      await widget.service.loadConfiguration();
      final savedMapbox =
          (await _secureStorage.read(key: _mapboxStorageKey))?.trim() ?? '';
      const compileToken = String.fromEnvironment(
        'MAPBOX_PUBLIC_TOKEN',
        defaultValue:
            '',
      );
      final config = widget.service.configuration;
      if (!mounted) return;
      _hostController.text = config.host;
      _portController.text = config.port.toString();
      _pathController.text = config.path;
      _usernameController.text = config.username;
      _passwordController.text = config.password;
      _clientIdController.text = config.clientId.isEmpty
          ? MQTTService.generateClientId()
          : config.clientId;
      _mapboxTokenController.text =
          savedMapbox.isNotEmpty ? savedMapbox : compileToken;
      setState(() {
        _transport = config.transport;
        _isLoading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _configurationError = 'Gagal memuat konfigurasi: $error';
        _isLoading = false;
      });
    }
  }

  MqttConnectionConfig _readForm() {
    return MqttConnectionConfig(
      host: _hostController.text.trim(),
      port: int.parse(_portController.text.trim()),
      transport: _transport,
      path: _pathController.text.trim(),
      username: _usernameController.text.trim(),
      password: _passwordController.text,
      clientId: _clientIdController.text.trim(),
    );
  }

  bool _validateForm() => _formKey.currentState?.validate() ?? false;

  Future<void> _saveMapboxToken() async {
    final token = _mapboxTokenController.text.trim();
    await _secureStorage.write(key: _mapboxStorageKey, value: token);
    if (token.isNotEmpty) {
      mapbox.MapboxOptions.setAccessToken(token);
    }
    widget.onMapboxTokenChanged?.call(token);
  }

  Future<void> _saveConfiguration() async {
    if (!_validateForm()) return;
    setState(() => _isSaving = true);
    try {
      await widget.service.saveConfiguration(_readForm());
      await _saveMapboxToken();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Pengaturan MQTT & Mapbox tersimpan di perangkat'),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Gagal menyimpan pengaturan: $error')),
      );
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  Future<void> _connect() async {
    if (!_validateForm()) return;
    await _saveMapboxToken();
    final connected = await widget.service.connect(configuration: _readForm());
    if (!mounted) return;
    if (connected) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Broker MQTT berhasil terhubung')),
      );
      widget.onConnected();
    }
  }

  void _selectTransport(MqttTransport? transport) {
    if (transport == null) return;
    setState(() {
      _transport = transport;
      _portController.text = switch (transport) {
        MqttTransport.wss => '8084',
        MqttTransport.ws => '8083',
        MqttTransport.mqttTls => '8883',
        MqttTransport.mqtt => '1883',
      };
      if (transport == MqttTransport.wss || transport == MqttTransport.ws) {
        if (_pathController.text.trim().isEmpty) {
          _pathController.text = '/mqtt';
        }
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: ListenableBuilder(
        listenable: widget.service,
        builder: (context, _) {
          if (_isLoading) {
            return const Center(
              child: CircularProgressIndicator(color: Color(0xFF60A5FA)),
            );
          }
          return _buildContent();
        },
      ),
    );
  }

  Widget _buildContent() {
    final service = widget.service;
    final isWebSocket =
        _transport == MqttTransport.wss || _transport == MqttTransport.ws;
    final isBusy = _isSaving || service.isConnecting;

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 20, 16, 28),
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Broker Setup',
              style: TextStyle(
                color: Colors.white,
                fontSize: 22,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 5),
            const Text(
              'Atur koneksi MQTT untuk unit SmartLock Anda.',
              style: TextStyle(color: Color(0xFF8C8F94), fontSize: 13),
            ),
            const SizedBox(height: 18),
            _buildConnectionStatus(service),
            const SizedBox(height: 18),
            _buildSectionCard(
              title: 'Koneksi Broker',
              icon: Icons.settings_ethernet,
              children: [
                _buildField(
                  controller: _hostController,
                  label: 'Broker host',
                  hint: 'broker.example.com',
                  keyboardType: TextInputType.url,
                  validator: (value) => value == null || value.trim().isEmpty
                      ? 'Host wajib diisi'
                      : null,
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<MqttTransport>(
                  initialValue: _transport,
                  decoration: _fieldDecoration('Transport'),
                  dropdownColor: const Color(0xFF252729),
                  style: const TextStyle(color: Colors.white, fontSize: 14),
                  items: const [
                    DropdownMenuItem(
                      value: MqttTransport.wss,
                      child: Text('WebSocket Secure (WSS)'),
                    ),
                    DropdownMenuItem(
                      value: MqttTransport.ws,
                      child: Text('WebSocket (WS)'),
                    ),
                    DropdownMenuItem(
                      value: MqttTransport.mqttTls,
                      child: Text('MQTT over TLS'),
                    ),
                    DropdownMenuItem(
                      value: MqttTransport.mqtt,
                      child: Text('MQTT TCP (tanpa TLS)'),
                    ),
                  ],
                  onChanged: isBusy ? null : _selectTransport,
                ),
                const SizedBox(height: 12),
                _buildField(
                  controller: _portController,
                  label: 'Port',
                  hint: '8084',
                  keyboardType: TextInputType.number,
                  validator: (value) {
                    final port = int.tryParse(value?.trim() ?? '');
                    if (port == null || port < 1 || port > 65535) {
                      return 'Masukkan port antara 1 dan 65535';
                    }
                    return null;
                  },
                ),
                if (isWebSocket) ...[
                  const SizedBox(height: 12),
                  _buildField(
                    controller: _pathController,
                    label: 'WebSocket path',
                    hint: '/mqtt',
                    keyboardType: TextInputType.url,
                    validator: (value) =>
                        value == null || value.trim().isEmpty
                            ? 'Path WebSocket wajib diisi'
                            : null,
                  ),
                ],
                const SizedBox(height: 12),
                _buildField(
                  controller: _clientIdController,
                  label: 'Client ID',
                  hint: 'Kosongkan untuk dibuat otomatis',
                  validator: (value) {
                    if (value != null &&
                        value.trim() == MQTTService.esp32ClientId) {
                      return 'Gunakan Client ID berbeda dari ESP32';
                    }
                    return null;
                  },
                ),
                const SizedBox(height: 10),
                const Text(
                  'Preset EMQX: WSS · port 8084 · path /mqtt. '
                  'Gunakan Client ID unik untuk setiap aplikasi.',
                  style: TextStyle(
                    color: Color(0xFF8C8F94),
                    fontSize: 11,
                    height: 1.4,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            _buildSectionCard(
              title: 'Autentikasi',
              icon: Icons.lock_outline,
              children: [
                _buildField(
                  controller: _usernameController,
                  label: 'Username',
                  hint: 'Opsional jika broker mengizinkan anonymous',
                  textCapitalization: TextCapitalization.none,
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: _passwordController,
                  obscureText: !_showPassword,
                  style: const TextStyle(color: Colors.white, fontSize: 14),
                  decoration: _fieldDecoration('Password').copyWith(
                    suffixIcon: IconButton(
                      tooltip: _showPassword
                          ? 'Sembunyikan password'
                          : 'Tampilkan password',
                      onPressed: () =>
                          setState(() => _showPassword = !_showPassword),
                      icon: Icon(
                        _showPassword
                            ? Icons.visibility_off_outlined
                            : Icons.visibility_outlined,
                        color: const Color(0xFF8C8F94),
                        size: 19,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                const Text(
                  'Password disimpan menggunakan penyimpanan aman perangkat.',
                  style: TextStyle(
                    color: Color(0xFF8C8F94),
                    fontSize: 11,
                    height: 1.4,
                  ),
                ),
                if (_transport == MqttTransport.ws ||
                    _transport == MqttTransport.mqtt) ...[
                  const SizedBox(height: 10),
                  const Text(
                    'Koneksi ini tidak memakai TLS. Hindari mengirim kredensial '
                    'melalui jaringan publik.',
                    style: TextStyle(
                      color: Color(0xFFFFC857),
                      fontSize: 11,
                      height: 1.4,
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 14),
            _buildSectionCard(
              title: 'Mapbox 3D Navigation (Free Plan)',
              icon: Icons.navigation_outlined,
              children: [
                _buildField(
                  controller: _mapboxTokenController,
                  label: 'Mapbox Public Token (pk.ey...)',
                  hint: 'Tempel public token Mapbox Anda',
                  textCapitalization: TextCapitalization.none,
                ),
                const SizedBox(height: 10),
                const Text(
                  'Dipakai untuk peta gedung 3D dark mode, pencarian lokasi, dan live turn-by-turn navigation.',
                  style: TextStyle(
                    color: Color(0xFF8C8F94),
                    fontSize: 11,
                    height: 1.4,
                  ),
                ),
              ],
            ),
            if (_configurationError != null) ...[
              const SizedBox(height: 14),
              _buildMessageCard(_configurationError!, isError: true),
            ],
            if (service.lastConnectionError != null) ...[
              const SizedBox(height: 14),
              _buildMessageCard(
                'Koneksi gagal:\n${service.lastConnectionError}',
                isError: true,
              ),
            ],
            const SizedBox(height: 18),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: isBusy ? null : _saveConfiguration,
                    icon: _isSaving
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.save_outlined, size: 18),
                    label: const Text('Simpan'),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      side: const BorderSide(color: Color(0xFF45484D)),
                      minimumSize: const Size.fromHeight(48),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: isBusy
                        ? null
                        : _connect,
                    icon: service.isConnecting
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Color(0xFF161719),
                            ),
                          )
                        : Icon(
                            service.isConnected
                                ? Icons.link_off
                                : Icons.link,
                            size: 18,
                          ),
                    label: Text(
                      service.isConnecting
                          ? 'Menghubungkan'
                          : service.isConnected
                              ? 'Reconnect'
                              : 'Connect',
                    ),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: const Color(0xFF161719),
                      minimumSize: const Size.fromHeight(48),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            if (service.isConnected) ...[
              const SizedBox(height: 4),
              TextButton.icon(
                onPressed: service.disconnect,
                icon: const Icon(Icons.link_off, size: 17),
                label: const Text('Putuskan koneksi'),
                style: TextButton.styleFrom(
                  foregroundColor: const Color(0xFFFF7675),
                ),
              ),
            ],
            if (service.isConnected) ...[
              const SizedBox(height: 12),
              OutlinedButton(
                onPressed: widget.onConnected,
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFF60A5FA),
                  side: const BorderSide(color: Color(0xFF60A5FA)),
                  minimumSize: const Size.fromHeight(46),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
                child: const Text('Buka Kontrol Unit'),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildConnectionStatus(MQTTService service) {
    final isConnected = service.isConnected;
    final isConnecting = service.isConnecting;
    final color = isConnecting
        ? const Color(0xFFFFC857)
        : isConnected
            ? const Color(0xFF60A5FA)
            : const Color(0xFFFF7675);
    final label = isConnecting
        ? 'MENGHUBUNGKAN'
        : isConnected
            ? 'BROKER TERHUBUNG'
            : 'BROKER TERPUTUS';

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFF252729),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Row(
        children: [
          if (isConnecting)
            const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: Color(0xFFFFC857),
              ),
            )
          else
            Icon(
              isConnected ? Icons.check_circle_outline : Icons.error_outline,
              color: color,
              size: 20,
            ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: TextStyle(
                    color: color,
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 0.5,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  '${service.brokerDisplay} · ${service.protocolDisplay}',
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Color(0xFFD1D3D6),
                    fontSize: 11,
                  ),
                ),
                if (isConnected) ...[
                  const SizedBox(height: 3),
                  Text(
                    service.isDeviceOnline
                        ? 'ESP32 online'
                        : 'Broker aktif · menunggu heartbeat ESP32',
                    style: const TextStyle(
                      color: Color(0xFF8C8F94),
                      fontSize: 11,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSectionCard({
    required String title,
    required IconData icon,
    required List<Widget> children,
  }) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFF1D2023),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: const Color(0xFF2B2D2F)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(icon, color: const Color(0xFF60A5FA), size: 18),
              const SizedBox(width: 8),
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          ...children,
        ],
      ),
    );
  }

  Widget _buildField({
    required TextEditingController controller,
    required String label,
    String? hint,
    TextInputType? keyboardType,
    TextCapitalization textCapitalization = TextCapitalization.none,
    String? Function(String?)? validator,
  }) {
    return TextFormField(
      controller: controller,
      keyboardType: keyboardType,
      textCapitalization: textCapitalization,
      autocorrect: false,
      style: const TextStyle(color: Colors.white, fontSize: 14),
      decoration: _fieldDecoration(label, hint: hint),
      validator: validator,
    );
  }

  InputDecoration _fieldDecoration(String label, {String? hint}) {
    return InputDecoration(
      labelText: label,
      hintText: hint,
      labelStyle: const TextStyle(color: Color(0xFFB5B8BD), fontSize: 13),
      hintStyle: const TextStyle(color: Color(0xFF686C72), fontSize: 12),
      filled: true,
      fillColor: const Color(0xFF252729),
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(4),
        borderSide: const BorderSide(color: Color(0xFF3A3C3E)),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(4),
        borderSide: const BorderSide(color: Color(0xFF3A3C3E)),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(4),
        borderSide: const BorderSide(color: Color(0xFF60A5FA)),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(4),
        borderSide: const BorderSide(color: Color(0xFFFF7675)),
      ),
    );
  }

  Widget _buildMessageCard(String message, {required bool isError}) {
    final color = isError
        ? const Color(0xFFFF7675)
        : const Color(0xFF60A5FA);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        message,
        style: TextStyle(color: color, fontSize: 12, height: 1.4),
      ),
    );
  }
}
