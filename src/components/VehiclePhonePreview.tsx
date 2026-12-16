import React, { useEffect, useRef, useState } from 'react';
import Tesla3DNavMap, { type VehicleMarkerMode } from './Tesla3DNavMap';

export type UnitControlKey =
  | 'alarm'
  | 'lock'
  | 'seat'
  | 'call'
  | 'fuel'
  | 'power'
  | 'starter';

interface VehiclePhonePreviewProps {
  activeHighlight?: UnitControlKey | null;
  onControlTriggered?: (key: UnitControlKey, mqttLog: string) => void;
}

type MqttTransport = 'wss' | 'ws' | 'mqttTls' | 'mqtt';

const DEFAULT_BROKER_HOST = 'sf1d606c.ala.asia-southeast1.emqxsl.com';
const ESP32_CLIENT_ID = 'ESP32_Smartlock_Mefby';
const MAPBOX_TOKEN_STORAGE_KEY = 'mefby_mapbox_public_token';
const DEFAULT_MAPBOX_PUBLIC_TOKEN = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN ?? '';

export const VehiclePhonePreview: React.FC<VehiclePhonePreviewProps> = ({
  activeHighlight,
  onControlTriggered,
}) => {
  // Core hardware & UI states matching lib/main.dart
  const [isAppConnected, setIsAppConnected] = useState(true);
  const [isDeviceOnline, setIsDeviceOnline] = useState(true);
  const [isLocked, setIsLocked] = useState(true);
  const [isRelayOn, setIsRelayOn] = useState(false);
  const [isAlarmOn, setIsAlarmOn] = useState(false);
  const [isAlarmAnimating, setIsAlarmAnimating] = useState(false);
  const [isCallBlinkOn, setIsCallBlinkOn] = useState(false);
  const [isCallAnimating, setIsCallAnimating] = useState(false);
  const [isSeatActive, setIsSeatActive] = useState(false);
  const [isFuelActive, setIsFuelActive] = useState(false);
  const [showSeatImage, setShowSeatImage] = useState(false);
  const [showFuelImage, setShowFuelImage] = useState(false);

  // Power self-check speedometer sweep (0 -> 120 -> 0) & swipe-to-start state
  const [isPowerSelfCheck, setIsPowerSelfCheck] = useState(false);
  const [selfCheckElapsedMs, setSelfCheckElapsedMs] = useState(0);
  const [isSpeedometerHeroActive, setIsSpeedometerHeroActive] = useState(false);
  const [simulatedSpeedKmh, setSimulatedSpeedKmh] = useState(105);
  const [isStarterRiding, setIsStarterRiding] = useState(false);
  const [bikeDragX, setBikeDragX] = useState(0);
  const [isDraggingBike, setIsDraggingBike] = useState(false);
  const didDragBikeRef = useRef(false);

  // Telemetry & Map states matching lib/main.dart
  const simulatedDistanceMeters = 8;
  const [dailyTripKm, setDailyTripKm] = useState<number>(0.0);
  const [activeNav, setActiveNav] = useState<number>(0);
  const [vehicleLabelIndex, setVehicleLabelIndex] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [previewClientId] = useState(
    () => `flutter_mefby_${Date.now().toString().slice(-6)}_4821`
  );

  // Map 3D Navigation states
  const [navMarkerMode, setNavMarkerMode] = useState<VehicleMarkerMode>('tesla');
  const [mapboxToken, setMapboxToken] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(MAPBOX_TOKEN_STORAGE_KEY)?.trim();
      return saved || DEFAULT_MAPBOX_PUBLIC_TOKEN;
    } catch {
      return DEFAULT_MAPBOX_PUBLIC_TOKEN;
    }
  });

  // Broker Setup (MqttSetupPage) states matching lib/mqtt_setup_page.dart
  const [brokerHost, setBrokerHost] = useState(DEFAULT_BROKER_HOST);
  const [transport, setTransport] = useState<MqttTransport>('wss');
  const [brokerPort, setBrokerPort] = useState('8084');
  const [wsPath, setWsPath] = useState('/mqtt');
  const [clientIdInput, setClientIdInput] = useState(previewClientId);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [setupFeedback, setSetupFeedback] = useState<string | null>(null);

  const alarmTimerRef = useRef<number | null>(null);
  const callTimerRef = useRef<number | null>(null);
  const seatImageTimerRef = useRef<number | null>(null);
  const fuelImageTimerRef = useRef<number | null>(null);
  const starterSlideTimerRef = useRef<number | null>(null);
  const powerRafRef = useRef<number | null>(null);
  const dragStartXRef = useRef<number>(0);

  useEffect(() => {
    const assetUrls = [
      '/assets/aistudio/off_7cb7e70a.png',
      '/assets/aistudio/on_6c1344e1.png',
      '/assets/aistudio/seat_dcb7aa10.png',
      '/assets/aistudio/fuel_02811d02.png',
      '/assets/aistudio/alarm_97266a30.png',
    ];
    assetUrls.forEach((src) => {
      const img = new window.Image();
      img.src = src;
      img.decode?.().catch(() => {});
    });

    const labelTimer = window.setInterval(() => {
      setVehicleLabelIndex((v) => (v + 1) % 2);
    }, 10000);

    return () => {
      window.clearInterval(labelTimer);
      if (alarmTimerRef.current) window.clearTimeout(alarmTimerRef.current);
      if (callTimerRef.current) window.clearTimeout(callTimerRef.current);
      if (seatImageTimerRef.current) window.clearTimeout(seatImageTimerRef.current);
      if (fuelImageTimerRef.current) window.clearTimeout(fuelImageTimerRef.current);
      if (starterSlideTimerRef.current) window.clearTimeout(starterSlideTimerRef.current);
      if (powerRafRef.current) window.cancelAnimationFrame(powerRafRef.current);
    };
  }, []);

  const isDeviceOffline = !isDeviceOnline;
  const alarmDisabled = isAlarmAnimating || isDeviceOffline;
  const lockDisabled = isRelayOn || isDeviceOffline;
  const seatDisabled = isRelayOn || isDeviceOffline;
  const callDisabled = isRelayOn || isDeviceOffline;
  const fuelDisabled = isRelayOn || isDeviceOffline;
  const powerDisabled = isLocked || isDeviceOffline;
  const canSwipeToStart =
    isRelayOn && !isDeviceOffline && !isStarterRiding && !isPowerSelfCheck;

  const stopPowerSelfCheck = () => {
    if (powerRafRef.current) {
      window.cancelAnimationFrame(powerRafRef.current);
      powerRafRef.current = null;
    }
    setIsPowerSelfCheck(false);
    setSelfCheckElapsedMs(0);
  };

  const startPowerSelfCheck = () => {
    stopPowerSelfCheck();
    setIsPowerSelfCheck(true);
    setSelfCheckElapsedMs(0);
    const startTime = performance.now();
    const tick = (now: number) => {
      const elapsed = now - startTime;
      if (elapsed >= 4000) {
        setIsPowerSelfCheck(false);
        setSelfCheckElapsedMs(0);
        powerRafRef.current = null;
        return;
      }
      setSelfCheckElapsedMs(elapsed);
      powerRafRef.current = window.requestAnimationFrame(tick);
    };
    powerRafRef.current = window.requestAnimationFrame(tick);
  };

  const triggerSeatPreview = () => {
    if (seatImageTimerRef.current) window.clearTimeout(seatImageTimerRef.current);
    if (fuelImageTimerRef.current) window.clearTimeout(fuelImageTimerRef.current);
    setIsCallBlinkOn(false);
    setIsCallAnimating(false);
    setShowFuelImage(false);
    setShowSeatImage(true);
    seatImageTimerRef.current = window.setTimeout(() => {
      setShowSeatImage(false);
    }, 3000);
  };

  const triggerFuelPreview = () => {
    if (fuelImageTimerRef.current) window.clearTimeout(fuelImageTimerRef.current);
    if (seatImageTimerRef.current) window.clearTimeout(seatImageTimerRef.current);
    setShowSeatImage(false);
    setIsCallBlinkOn(false);
    setIsCallAnimating(false);
    setShowFuelImage(true);
    fuelImageTimerRef.current = window.setTimeout(() => {
      setShowFuelImage(false);
    }, 3000);
  };

  // Alarm: 30 blinks (600ms red/alarm.png, 100ms off) matching _triggerAlarmAnimation
  const triggerAlarm = () => {
    if (alarmDisabled) return;

    onControlTriggered?.('alarm', "iot/alarm · 'TRIGGER'");
    setIsAlarmAnimating(true);

    let step = 0;
    const maxSteps = 60;
    const tick = () => {
      if (step >= maxSteps) {
        setIsAlarmOn(false);
        setIsAlarmAnimating(false);
        return;
      }
      const nextOn = step % 2 === 0;
      setIsAlarmOn(nextOn);
      step += 1;
      alarmTimerRef.current = window.setTimeout(tick, nextOn ? 600 : 100);
    };
    tick();
  };

  // Call: 2 blinks (600ms red/alarm.png, 100ms / 750ms) matching _triggerCallAnimation
  const triggerCallMode = () => {
    if (callDisabled || isCallAnimating || isRelayOn) return;
    if (seatImageTimerRef.current) window.clearTimeout(seatImageTimerRef.current);
    if (fuelImageTimerRef.current) window.clearTimeout(fuelImageTimerRef.current);
    if (callTimerRef.current) window.clearTimeout(callTimerRef.current);

    setShowSeatImage(false);
    setShowFuelImage(false);
    setIsCallAnimating(true);
    setIsCallBlinkOn(true);
    onControlTriggered?.('call', "iot/call · 'TRIGGER'");

    // Blink 1 ON (600ms) -> OFF (100ms) -> Blink 2 ON (600ms) -> OFF (750ms) -> done
    callTimerRef.current = window.setTimeout(() => {
      setIsCallBlinkOn(false);
      callTimerRef.current = window.setTimeout(() => {
        setIsCallBlinkOn(true);
        callTimerRef.current = window.setTimeout(() => {
          setIsCallBlinkOn(false);
          callTimerRef.current = window.setTimeout(() => {
            setIsCallAnimating(false);
          }, 750);
        }, 600);
      }, 100);
    }, 600);
  };

  const handleLockToggle = () => {
    if (lockDisabled) return;
    const nextLocked = !isLocked;
    setIsLocked(nextLocked);
    onControlTriggered?.(
      'lock',
      `iot/lock · '${nextLocked ? 'LOCKED' : 'UNLOCK'}'`
    );
  };

  const handlePowerToggle = () => {
    if (powerDisabled) return;
    const nextRelay = !isRelayOn;
    if (nextRelay) {
      if (seatImageTimerRef.current) window.clearTimeout(seatImageTimerRef.current);
      if (fuelImageTimerRef.current) window.clearTimeout(fuelImageTimerRef.current);
      if (callTimerRef.current) window.clearTimeout(callTimerRef.current);
      if (starterSlideTimerRef.current) window.clearTimeout(starterSlideTimerRef.current);
      setIsStarterRiding(false);
      setIsDraggingBike(false);
      setBikeDragX(0);
      setShowSeatImage(false);
      setIsCallBlinkOn(false);
      setIsCallAnimating(false);
      setShowFuelImage(false);
      startPowerSelfCheck();
    } else {
      stopPowerSelfCheck();
      if (starterSlideTimerRef.current) window.clearTimeout(starterSlideTimerRef.current);
      setIsStarterRiding(false);
      setIsDraggingBike(false);
      setBikeDragX(0);
    }
    setIsRelayOn(nextRelay);
    setIsSpeedometerHeroActive(false);
    onControlTriggered?.(
      'power',
      `iot/power · '${nextRelay ? 'ON' : 'OFF'}'`
    );
  };

  const triggerStarterRide = () => {
    if (!canSwipeToStart) return;
    setIsDraggingBike(false);
    setBikeDragX(0);
    setIsStarterRiding(true);
    setDailyTripKm((prev) => Number((prev + 0.1).toFixed(1)));
    onControlTriggered?.('starter', "iot/starter · 'TRIGGER'");
    if (starterSlideTimerRef.current) window.clearTimeout(starterSlideTimerRef.current);
    starterSlideTimerRef.current = window.setTimeout(() => {
      setIsStarterRiding(false);
    }, 2400);
  };

  // Drag handlers for motorcycle swipe-to-start
  const handleBikePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canSwipeToStart) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartXRef.current = e.clientX;
    didDragBikeRef.current = false;
    setIsDraggingBike(true);
  };

  const handleBikePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingBike || !canSwipeToStart) return;
    const rawDelta = e.clientX - dragStartXRef.current;
    if (Math.abs(rawDelta) > 6) {
      didDragBikeRef.current = true;
    }
    const delta = Math.max(0, Math.min(220, rawDelta));
    setBikeDragX(delta);
  };

  const handleBikePointerEnd = () => {
    if (!isDraggingBike || !canSwipeToStart) {
      setIsDraggingBike(false);
      setBikeDragX(0);
      return;
    }
    setIsDraggingBike(false);
    if (bikeDragX >= 100) {
      triggerStarterRide();
    } else {
      setBikeDragX(0);
    }
  };

  // Vehicle asset selection matching _resolveVehicleImageIndex() in lib/main.dart
  const activeVehicleKey: 'off' | 'on' | 'seat' | 'fuel' | 'alarm' =
    isAlarmOn || isCallBlinkOn
      ? 'alarm'
      : isRelayOn
      ? 'on'
      : showSeatImage
      ? 'seat'
      : showFuelImage
      ? 'fuel'
      : 'off';

  const vehicleAssets: Array<{
    key: 'off' | 'on' | 'seat' | 'fuel' | 'alarm';
    src: string;
    alt: string;
  }> = [
    { key: 'off', src: '/assets/aistudio/off_7cb7e70a.png', alt: 'Aerox 155 VVA OFF' },
    { key: 'on', src: '/assets/aistudio/on_6c1344e1.png', alt: 'Aerox 155 VVA ON' },
    { key: 'seat', src: '/assets/aistudio/seat_dcb7aa10.png', alt: 'Aerox 155 VVA Seat Open' },
    { key: 'fuel', src: '/assets/aistudio/fuel_02811d02.png', alt: 'Aerox 155 VVA Fuel Open' },
    { key: 'alarm', src: '/assets/aistudio/alarm_97266a30.png', alt: 'Aerox 155 VVA Alarm Blink' },
  ];

  // Telemetry formatting matching lib/main.dart
  const formattedDistance =
    simulatedDistanceMeters < 1000
      ? `${Math.round(simulatedDistanceMeters)} m`
      : `${(simulatedDistanceMeters / 1000).toFixed(1)} km`;

  const rangeTextColorClass =
    simulatedDistanceMeters <= 500
      ? 'text-white'
      : simulatedDistanceMeters < 1000
      ? 'text-[#FACC15]'
      : 'text-[#FF7675]';

  const appSignalHealthy = isAppConnected;
  const bikeSignalHealthy = isDeviceOnline;

  // Power self-check speedometer & READY TO GO tap-to-speedometer calculation
  const canToggleSpeedometerHero =
    isRelayOn &&
    !isDeviceOffline &&
    !isAlarmAnimating &&
    !isCallAnimating &&
    !isStarterRiding &&
    !showSeatImage &&
    !showFuelImage &&
    !isPowerSelfCheck;

  const toggleSpeedometerHero = () => {
    if (!canToggleSpeedometerHero) return;
    setIsSpeedometerHeroActive((prev) => !prev);
  };

  const isScrambling = isPowerSelfCheck && isRelayOn;
  const isSelfCheckSpeed =
    isScrambling &&
    !isAlarmAnimating &&
    !isCallAnimating &&
    !isStarterRiding &&
    !isDeviceOffline &&
    !showSeatImage &&
    !showFuelImage;
  const isUserSpeedometerMode = canToggleSpeedometerHero && isSpeedometerHeroActive;
  const isSpeedDisplay = isSelfCheckSpeed || isUserSpeedometerMode;
  const scrambleProgress = isScrambling
    ? Math.max(0, Math.min(1, selfCheckElapsedMs / 4000))
    : 0;
  const sweepProgress =
    scrambleProgress <= 0.5
      ? scrambleProgress * 2
      : (1 - scrambleProgress) * 2;
  const displayedSpeed = isSelfCheckSpeed
    ? Math.round(sweepProgress * 120)
    : simulatedSpeedKmh;

  // Hero lines matching lib/main.dart lines 1150-1172
  const heroLines: string[] = isAlarmAnimating
    ? ['ALARM', 'MODE']
    : isCallAnimating
    ? ['CALL', 'MODE']
    : isStarterRiding
    ? ['START', 'DRIVING']
    : isDeviceOffline
    ? ['UNIT', 'OFFLINE']
    : showSeatImage
    ? ['SEAT', 'OPENED']
    : showFuelImage
    ? ['FUEL', 'OPENED']
    : isSpeedDisplay
    ? [`${displayedSpeed}`]
    : isRelayOn
    ? ['READY', 'TO GO']
    : isLocked
    ? ['UNLOCK', 'BIKE']
    : ['ALL', 'GOOD'];

  const heroColorStyle =
    isAlarmOn || isCallBlinkOn
      ? '#FF7675'
      : isScrambling
      ? `rgb(${Math.round(158 + 97 * scrambleProgress)}, ${Math.round(
          158 + 97 * scrambleProgress
        )}, ${Math.round(158 + 97 * scrambleProgress)})`
      : '#FFFFFF';

  const protocolLabel =
    transport === 'wss'
      ? 'MQTT over WSS'
      : transport === 'ws'
      ? 'MQTT over WS'
      : transport === 'mqttTls'
      ? 'MQTT over TLS'
      : 'MQTT TCP';

  return (
    <div className="mx-auto flex w-full max-w-[378px] flex-col gap-3 select-none">
      {/* Simulator link bar above phone shell */}
      <div className="flex flex-col gap-2 rounded-lg border border-zinc-800 bg-[#16181C] px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-zinc-400">Simulasi Link MQTT</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsAppConnected((v) => !v)}
              className={`min-h-[30px] rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                isAppConnected
                  ? 'bg-[#60A5FA]/15 text-[#60A5FA] hover:bg-[#60A5FA]/25'
                  : 'bg-[#FF7675]/15 text-[#FF7675] hover:bg-[#FF7675]/25'
              }`}
            >
              {isAppConnected ? 'App ON' : 'App OFF'}
            </button>
            <button
              type="button"
              onClick={() => setIsDeviceOnline((v) => !v)}
              className={`min-h-[30px] rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                isDeviceOnline
                  ? 'bg-[#60A5FA]/15 text-[#60A5FA] hover:bg-[#60A5FA]/25'
                  : 'bg-[#FF7675]/15 text-[#FF7675] hover:bg-[#FF7675]/25'
              }`}
            >
              {isDeviceOnline ? 'ESP32 Online' : 'ESP32 Offline'}
            </button>
          </div>
        </div>
        {isUserSpeedometerMode && (
          <div className="flex items-center gap-2 border-t border-zinc-800/80 pt-1.5">
            <span className="shrink-0 text-[11px] text-zinc-400">
              Speed GPS
            </span>
            <input
              type="range"
              min={0}
              max={120}
              value={simulatedSpeedKmh}
              onChange={(e) => setSimulatedSpeedKmh(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-[#38BDF8]"
            />
            <span className="w-14 shrink-0 text-right font-mono text-[11px] font-semibold text-white tabular-nums">
              {simulatedSpeedKmh} km/h
            </span>
          </div>
        )}
      </div>

      {/* Crisp phone shell */}
      <div className="rounded-[44px] bg-[#F3F4F6] p-[10px] shadow-[0_28px_70px_-15px_rgba(0,0,0,0.75)] ring-1 ring-white/20">
        <div className="relative flex h-[760px] flex-col overflow-hidden rounded-[35px] bg-[#161719] text-white">
          {/* Body (4 tabs matching IndexedStack in lib/main.dart) */}
          <div className="flex flex-1 flex-col overflow-hidden bg-[#161719]">
            {activeNav === 0 ? (
              <div className="flex flex-1 flex-col overflow-y-auto">
                {/* _buildTopHeader: #1B1D20 seamless with hero */}
                <div className="flex h-[54px] shrink-0 items-center justify-between bg-[#1B1D20] px-4 pt-1">
                  {/* Left: Bell icon (Alarm) */}
                  <button
                    type="button"
                    onClick={triggerAlarm}
                    title="Trigger Alarm (iot/alarm)"
                    aria-label="Trigger Alarm"
                    className={`flex h-9 w-9 items-center justify-center rounded-md transition-opacity hover:bg-white/10 ${
                      alarmDisabled && !isAlarmOn ? 'opacity-40' : 'opacity-100'
                    } ${activeHighlight === 'alarm' ? 'bg-white/15' : ''} ${
                      isAlarmOn ? 'text-[#FF7675]' : 'text-white'
                    }`}
                  >
                    {isAlarmOn ? (
                      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M7.58 4.08L6.15 2.65C3.75 4.48 2.17 7.3 2.03 10.5h2a8.445 8.445 0 0 1 3.55-6.42zm12.39 6.42h2c-.15-3.2-1.73-6.02-4.12-7.85l-1.42 1.43a8.495 8.495 0 0 1 3.54 6.42zM18 11c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2v-5zm-6 11c.14 0 .27-.01.4-.04.65-.14 1.18-.58 1.44-1.18.1-.24.15-.5.15-.78h-4c.01 1.1.9 2 2.01 2z" />
                      </svg>
                    ) : (
                      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2zm-2 1H8v-6c0-2.48 1.51-4.5 4-4.5s4 2.02 4 4.5v6z" />
                      </svg>
                    )}
                  </button>

                  {/* Center: Vehicle Title */}
                  <button
                    type="button"
                    onClick={() => setVehicleLabelIndex((v) => (v + 1) % 2)}
                    className="text-[16px] font-bold tracking-[-0.02em] text-white"
                  >
                    {vehicleLabelIndex === 0 ? 'Aerox 155 VVA' : 'W 3601 QY'}
                  </button>

                  {/* Right: Processor Chip Icon -> opens Tab 3 (Broker Setup) */}
                  <button
                    type="button"
                    onClick={() => setActiveNav(3)}
                    title="Pengaturan MQTT"
                    aria-label="Pengaturan koneksi MQTT"
                    className={`flex h-9 w-9 items-center justify-center rounded-md transition-colors hover:bg-white/10 ${
                      isDeviceOnline ? 'text-white' : 'text-[#FF7675]'
                    }`}
                  >
                    <svg
                      className="h-[22px] w-[22px]"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.45"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="6" y="6" width="12" height="12" rx="2" />
                      <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
                      <line x1="9" y1="2.8" x2="9" y2="6" />
                      <line x1="12" y1="2.8" x2="12" y2="6" />
                      <line x1="15" y1="2.8" x2="15" y2="6" />
                      <line x1="9" y1="18" x2="9" y2="21.2" />
                      <line x1="12" y1="18" x2="12" y2="21.2" />
                      <line x1="15" y1="18" x2="15" y2="21.2" />
                      <line x1="2.8" y1="9" x2="6" y2="9" />
                      <line x1="2.8" y1="12" x2="6" y2="12" />
                      <line x1="2.8" y1="15" x2="6" y2="15" />
                      <line x1="18" y1="9" x2="21.2" y2="9" />
                      <line x1="18" y1="12" x2="21.2" y2="12" />
                      <line x1="18" y1="15" x2="21.2" y2="15" />
                    </svg>
                  </button>
                </div>

                {/* Main dashboard content */}
                <div className="flex flex-1 flex-col justify-between">
                  {/* _buildHeroSection */}
                  <div
                    onClick={() => {
                      if (!didDragBikeRef.current) {
                        toggleSpeedometerHero();
                      }
                      didDragBikeRef.current = false;
                    }}
                    title={
                      canToggleSpeedometerHero
                        ? isSpeedometerHeroActive
                          ? 'Klik untuk kembali ke READY TO GO'
                          : 'Klik READY TO GO untuk menampilkan speedometer'
                        : undefined
                    }
                    className={`relative min-h-[268px] flex-1 overflow-hidden bg-gradient-to-b from-[#1B1D20] via-[#191B1E] to-[#161719] ${
                      canToggleSpeedometerHero ? 'cursor-pointer' : ''
                    }`}
                  >
                    {/* Speedometer circular arc gauge OR Giant Bebas Neue Headline behind motorcycle */}
                    {isSpeedDisplay ? (
                      <SpeedometerHeroGauge
                        speedKmh={displayedSpeed}
                        maxSpeedKmh={120}
                        numberColor={heroColorStyle}
                      />
                    ) : (
                      <div className="pointer-events-none absolute top-[10px] left-[9px] z-[5]">
                        <div
                          className="font-bebas whitespace-nowrap text-[124px] leading-[0.82] tracking-[-0.02em]"
                          style={{ color: heroColorStyle }}
                        >
                          {heroLines.map((line, index) => (
                            <div key={`${line}-${index}`}>{line}</div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Interactive swipeable motorcycle layer */}
                    <div
                      onPointerDown={handleBikePointerDown}
                      onPointerMove={handleBikePointerMove}
                      onPointerUp={handleBikePointerEnd}
                      onPointerCancel={handleBikePointerEnd}
                      onDoubleClick={canSwipeToStart ? triggerStarterRide : undefined}
                      title={
                        canSwipeToStart
                          ? 'Klik untuk speedometer · Geser motor ke kanan untuk Starter'
                          : undefined
                      }
                      className={`absolute inset-x-0 bottom-0 z-10 h-[218px] ${
                        canSwipeToStart ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${isStarterRiding ? 'animate-starter-ride' : ''}`}
                      style={
                        !isStarterRiding
                          ? {
                              transform: `translate3d(${bikeDragX}px, 0, 0)`,
                              transition: isDraggingBike
                                ? 'none'
                                : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
                            }
                          : undefined
                      }
                    >
                      {!imageFailed ? (
                        vehicleAssets.map((asset) => (
                          <img
                            key={asset.key}
                            src={asset.src}
                            alt={asset.alt}
                            loading="eager"
                            decoding="sync"
                            draggable={false}
                            referrerPolicy="no-referrer"
                            onError={() => setImageFailed(true)}
                            className={`pointer-events-none absolute inset-0 h-full w-full object-contain object-bottom ${
                              activeVehicleKey === asset.key ? 'opacity-100' : 'opacity-0'
                            }`}
                          />
                        ))
                      ) : (
                        <div className="flex h-full w-full items-center justify-center rounded-lg bg-gradient-to-br from-[#2A2C2E] to-[#1A1C1E]">
                          <span className="text-xs font-medium text-zinc-400">
                            Aerox 155 VVA
                          </span>
                        </div>
                      )}
                    </div>

                    {/* "Slide to Start >" shimmer cue when Power ON */}
                    {canSwipeToStart && (
                      <button
                        type="button"
                        onClick={triggerStarterRide}
                        className="absolute inset-x-0 bottom-[14px] z-20 flex items-center justify-center gap-0.5 text-white transition-opacity"
                        style={{ opacity: Math.max(0, 1 - bikeDragX / 95) }}
                        title="Klik atau geser motor ke kanan untuk Starter"
                      >
                        <span className="animate-slide-nudge flex items-center gap-0.5 text-[14px] font-semibold tracking-[0.01em] drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
                          <span>Slide to Start</span>
                          <svg
                            className="h-5 w-5"
                            viewBox="0 0 24 24"
                            fill="currentColor"
                          >
                            <path d="M9.29 6.71a.996.996 0 0 0 0 1.41L13.17 12l-3.88 3.88a.996.996 0 1 0 1.41 1.41l4.59-4.59a.996.996 0 0 0 0-1.41L10.7 6.7c-.38-.38-1.02-.38-1.41.01z" />
                          </svg>
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Lower Stack (Telemetry Summary + Fuel Level + 5-Button Control Bar + Feature Cards) */}
                  <div className="px-4 pt-1 pb-4">
                    {/* _buildTelemetrySummaryRow */}
                    <div className="mb-2.5 flex items-center justify-between pt-1">
                      <div className="flex items-baseline">
                        <span className="text-[10.5px] font-medium tracking-[0.02em] text-[#9CA3AF]">
                          DAILY:&nbsp;
                        </span>
                        <span className="text-[13px] font-bold tabular-nums text-white">
                          {dailyTripKm.toFixed(1)} km
                        </span>
                      </div>

                      <div className="flex items-baseline">
                        <span
                          className={`text-[10.5px] font-medium tracking-[0.02em] ${
                            simulatedDistanceMeters >= 1000
                              ? 'text-[#FF7675]'
                              : 'text-[#9CA3AF]'
                          }`}
                        >
                          RANGE:&nbsp;
                        </span>
                        <span
                          className={`text-[13px] font-bold tabular-nums ${rangeTextColorClass}`}
                        >
                          {formattedDistance}
                        </span>
                      </div>

                      <div className="flex items-center">
                        <span className="text-[10.5px] font-medium tracking-[0.02em] text-[#9CA3AF]">
                          MQTT
                        </span>
                        <span className="ml-[5px] inline-flex items-center gap-[3px]">
                          <SignalBars active={appSignalHealthy} />
                          <span
                            className={`text-[10.5px] font-bold ${
                              appSignalHealthy ? 'text-white' : 'text-[#FF7675]'
                            }`}
                          >
                            APP
                          </span>
                        </span>
                        <span className="px-1 text-[10.5px] font-semibold text-[#8C8F94]">
                          /
                        </span>
                        <span className="inline-flex items-center gap-[3px]">
                          <SignalBars active={bikeSignalHealthy} />
                          <span
                            className={`text-[10.5px] font-bold ${
                              bikeSignalHealthy ? 'text-white' : 'text-[#FF7675]'
                            }`}
                          >
                            BIKE
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* _buildFuelLevelCard */}
                    <div className="mb-2.5 rounded-[4px] bg-[#252729] px-4 pt-3.5 pb-3">
                      <div className="mb-3 h-[3.5px] w-full overflow-hidden rounded-[2px] bg-[#3E4042]">
                        <div
                          className={`h-full w-[85%] rounded-[2px] transition-colors ${
                            isDeviceOffline ? 'bg-[#8C8F94]' : 'bg-white'
                          }`}
                        />
                      </div>

                      <div className="flex items-end justify-between">
                        <div className="flex items-center gap-2.5">
                          <svg
                            className="h-[20px] w-[20px] text-white/70"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.65"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <rect x="4.5" y="3.5" width="10.5" height="17.5" rx="1.8" />
                            <rect x="6.7" y="5.8" width="6.1" height="4.4" rx="0.8" />
                            <line x1="3.5" y1="21" x2="16" y2="21" />
                            <path d="M15 9h2.5c1.1 0 1.7.8 1.7 2v6.5c0 1.2-.8 2-1.9 2s-1.8-.8-1.8-2v-2" />
                            <line x1="17.2" y1="5" x2="19.6" y2="7.6" />
                          </svg>
                          <span className="text-[13.5px] font-normal text-[#E5E7EB]">
                            Fuel Level
                          </span>
                        </div>

                        <div className="flex items-baseline tabular-nums leading-none">
                          <span className="text-[22px] font-bold text-white">85</span>
                          <span className="ml-1 text-[13px] font-medium text-[#D1D3D6]">
                            %
                          </span>
                          <span className="mx-1.5 text-[14px] text-[#8C8F94]">/</span>
                          <span className="text-[22px] font-bold text-white">4.6</span>
                          <span className="ml-1 text-[13px] font-medium text-[#D1D3D6]">
                            L
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* _buildUnitControlBar:
                        1. Lock/Unlock | 2. Seat | 3. Call | 4. Fuel | 5. On/Off */}
                    <div className="mb-2.5 grid h-[60px] grid-cols-5 items-center rounded-[4px] bg-[#252729]">
                      {/* 1. Lock / Unlock */}
                      <button
                        type="button"
                        onClick={handleLockToggle}
                        title="Lock / Unlock (iot/lock)"
                        aria-label="Lock or unlock vehicle"
                        className={`relative flex h-full flex-col items-center justify-center rounded-l-[4px] transition-all hover:bg-white/[0.06] active:scale-95 ${
                          lockDisabled ? 'opacity-35' : 'opacity-100'
                        } ${activeHighlight === 'lock' ? 'bg-white/[0.08]' : ''}`}
                      >
                        <svg
                          className={`h-[24px] w-[24px] transition-colors ${
                            !isLocked ? 'text-[#60A5FA]' : 'text-white'
                          }`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect x="4" y="10" width="16" height="11.5" rx="2.5" />
                          <line x1="12" y1="14" x2="12" y2="17.5" />
                          {isLocked ? (
                            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                          ) : (
                            <path d="M8 10V6.5a4.1 4.1 0 0 1 8-1.2l2.5 1.2" />
                          )}
                        </svg>
                        {!isLocked && !lockDisabled && (
                          <span className="mt-1 h-[2px] w-[14px] rounded-[1px] bg-[#60A5FA]" />
                        )}
                      </button>

                      {/* 2. Seat */}
                      <button
                        type="button"
                        onMouseDown={() => {
                          if (!seatDisabled) setIsSeatActive(true);
                        }}
                        onMouseUp={() => setIsSeatActive(false)}
                        onMouseLeave={() => setIsSeatActive(false)}
                        onClick={() => {
                          if (seatDisabled) return;
                          triggerSeatPreview();
                          onControlTriggered?.('seat', "iot/seat · 'TRIGGER'");
                        }}
                        title="Seat (iot/seat)"
                        aria-label="Open seat"
                        className={`relative flex h-full flex-col items-center justify-center transition-all hover:bg-white/[0.06] active:scale-95 ${
                          seatDisabled ? 'opacity-35' : 'opacity-100'
                        } ${activeHighlight === 'seat' ? 'bg-white/[0.08]' : ''}`}
                      >
                        <svg
                          className={`h-[24px] w-[24px] transition-colors ${
                            isSeatActive ? 'text-[#FF7675]' : 'text-white'
                          }`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect x="7.2" y="2.2" width="4.6" height="3.6" rx="1.6" />
                          <path d="M6.5 7.2L5.2 17c-.2 1.8.8 2.5 2.4 2.5h10.9c1.3 0 1.7-.9 1.5-1.7-.2-1-.9-1.3-2.2-1.3h-7.3l.9-8.3c.2-1.2-.6-1.2-1.6-1.2H7.4Z" />
                          <line x1="8" y1="21.8" x2="17.5" y2="21.8" />
                        </svg>
                      </button>

                      {/* 3. Call (2-blink CALL MODE) */}
                      <button
                        type="button"
                        onClick={triggerCallMode}
                        title="Call (iot/call)"
                        aria-label="Trigger call mode"
                        className={`relative flex h-full flex-col items-center justify-center transition-all hover:bg-white/[0.06] active:scale-95 ${
                          callDisabled ? 'opacity-35' : 'opacity-100'
                        } ${activeHighlight === 'call' ? 'bg-white/[0.08]' : ''}`}
                      >
                        <svg
                          className={`h-[22px] w-[22px] transition-colors ${
                            isCallBlinkOn ? 'text-[#FF7675]' : 'text-white'
                          }`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M21.4 16.92v2.8c0 1.83-1.45 2-2.05 2-3.55-.37-7.25-2.12-10.45-5.32-3.2-3.2-4.95-6.9-5.32-10.45.17-2.05 2-2.05 2-2.05h2.8c1.47 0 1.8 1.55 1.8 1.55l.64 2.5c.28 1.2-.72 2.1-.72 2.1l-1.2 1.15c1.2 2.15 3.05 4 5.2 5.2l1.15-1.2c.9-1 2.1-.72 2.1-.72l2.5.64c1.55.33 1.55 1.8 1.55 1.8z" />
                        </svg>
                      </button>

                      {/* 4. Fuel */}
                      <button
                        type="button"
                        onMouseDown={() => {
                          if (!fuelDisabled) setIsFuelActive(true);
                        }}
                        onMouseUp={() => setIsFuelActive(false)}
                        onMouseLeave={() => setIsFuelActive(false)}
                        onClick={() => {
                          if (fuelDisabled) return;
                          triggerFuelPreview();
                          onControlTriggered?.('fuel', "iot/fuel · 'TRIGGER'");
                        }}
                        title="Fuel (iot/fuel)"
                        aria-label="Open fuel cap"
                        className={`relative flex h-full flex-col items-center justify-center transition-all hover:bg-white/[0.06] active:scale-95 ${
                          fuelDisabled ? 'opacity-35' : 'opacity-100'
                        } ${activeHighlight === 'fuel' ? 'bg-white/[0.08]' : ''}`}
                      >
                        <svg
                          className={`h-[24px] w-[24px] transition-colors ${
                            isFuelActive ? 'text-[#FF7675]' : 'text-white'
                          }`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect x="4.5" y="3.5" width="10.5" height="17.5" rx="1.8" />
                          <rect x="6.7" y="5.8" width="6.1" height="4.4" rx="0.8" />
                          <line x1="3.5" y1="21" x2="16" y2="21" />
                          <path d="M15 9h2.5c1.1 0 1.7.8 1.7 2v6.5c0 1.2-.8 2-1.9 2s-1.8-.8-1.8-2v-2" />
                          <line x1="17.2" y1="5" x2="19.6" y2="7.6" />
                        </svg>
                      </button>

                      {/* 5. On / Off */}
                      <button
                        type="button"
                        onClick={handlePowerToggle}
                        title="Power On / Off (iot/power)"
                        aria-label="Power on or off"
                        className={`relative flex h-full flex-col items-center justify-center rounded-r-[4px] transition-all hover:bg-white/[0.06] active:scale-95 ${
                          powerDisabled ? 'opacity-35' : 'opacity-100'
                        } ${activeHighlight === 'power' ? 'bg-white/[0.08]' : ''}`}
                      >
                        <svg
                          className={`h-[24px] w-[24px] transition-colors ${
                            isRelayOn ? 'text-[#60A5FA]' : 'text-white'
                          }`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
                          <line x1="12" y1="3.2" x2="12" y2="11.8" />
                        </svg>
                        {isRelayOn && !powerDisabled && (
                          <span className="mt-1 h-[2px] w-[14px] rounded-[1px] bg-[#60A5FA]" />
                        )}
                      </button>
                    </div>

                    {/* _buildFeatureCardsRow */}
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveNav(1)}
                        className="flex h-[122px] flex-col justify-between rounded-[4px] bg-[#252729] p-[14px] text-left transition-colors hover:bg-[#2B2D30]"
                      >
                        <svg
                          className="h-[22px] w-[26px] text-white"
                          viewBox="0 0 26 22"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M2 16l1.5-4.5h10L15.5 16H2Z" />
                          <circle cx="17.5" cy="6.5" r="3.5" />
                          <circle cx="17.5" cy="6.5" r="1" />
                        </svg>
                        <div>
                          <div className="text-[15px] font-bold tracking-[-0.02em] text-white">
                            3D Live Navigation
                          </div>
                          <div className="mt-1 text-[12px] leading-[1.32] text-[#D1D3D6]">
                            Tesla Dark Mode
                            <br />
                            Randukuning
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveNav(2)}
                        className="flex h-[122px] flex-col justify-between rounded-[4px] bg-[#252729] p-[14px] text-left transition-colors hover:bg-[#2B2D30]"
                      >
                        <svg
                          className="h-[22px] w-[26px] text-white"
                          viewBox="0 0 26 22"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <rect x="6" y="5" width="13" height="9.5" rx="2" />
                          <circle cx="12.5" cy="9.8" r="2.3" />
                          <ellipse
                            cx="12.5"
                            cy="10.8"
                            rx="11.5"
                            ry="4"
                            transform="rotate(-24 12.5 10.8)"
                          />
                        </svg>
                        <div>
                          <div className="text-[15px] font-bold tracking-[-0.02em] text-white">
                            Unit Telemetry
                          </div>
                          <div className="mt-1 text-[12px] leading-[1.32] text-[#D1D3D6]">
                            APP: {isAppConnected ? 'Connected' : 'Offline'}
                            <br />
                            ESP: {isDeviceOnline ? 'Online' : 'Offline'}
                          </div>
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : activeNav === 1 ? (
              /* _buildMapTab: Vertical 3D Dark Tesla-Style Live Navigation */
              <Tesla3DNavMap
                mapboxToken={mapboxToken}
                espDistanceLabel={formattedDistance}
                rangeTextColorClass={rangeTextColorClass}
                markerMode={navMarkerMode}
                onChangeMarkerMode={setNavMarkerMode}
                onOpenSettings={() => setActiveNav(3)}
                isRelayOn={isRelayOn}
              />
            ) : activeNav === 2 ? (
              /* _buildTelemetryTab */
              <div className="flex-1 overflow-y-auto p-4">
                <h3 className="mb-4 text-[20px] font-bold text-white">
                  Unit Telemetry &amp; MQTT Topics
                </h3>
                <div className="space-y-[10px]">
                  {[
                    ['Broker', `${brokerHost}:${brokerPort}`],
                    ['Protocol', protocolLabel],
                    ['App Client ID', clientIdInput || previewClientId],
                    ['ESP32 Client ID', ESP32_CLIENT_ID],
                    ['App Connection', isAppConnected ? 'CONNECTED' : 'DISCONNECTED'],
                    ['ESP32 Heartbeat', isDeviceOffline ? 'OFFLINE' : 'ONLINE'],
                    ['Last Status Payload', isRelayOn ? 'ON' : 'OFF'],
                    ['Lock Status', isLocked ? 'LOCKED' : 'UNLOCK'],
                    ['Call Status', isCallBlinkOn ? 'TRIGGER' : 'OFF'],
                    ['Lock State', isLocked ? 'LOCKED' : 'UNLOCK'],
                    ['Relay Power', isRelayOn ? 'ON' : 'OFF'],
                    ['Jarak App - ESP32', formattedDistance],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-3 rounded-[4px] bg-[#252729] px-3.5 py-3.5 text-[13px]"
                    >
                      <span className="text-[#D1D3D6]">{label}</span>
                      <span className="truncate text-right font-bold text-white">
                        {value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              /* _buildSettingsTab -> MqttSetupPage */
              <div className="flex-1 overflow-y-auto px-4 pt-5 pb-7">
                <h3 className="text-[22px] font-bold text-white">Broker Setup</h3>
                <p className="mt-1 text-[13px] text-[#8C8F94]">
                  Atur koneksi MQTT untuk unit SmartLock Anda.
                </p>

                {/* Connection status card */}
                <div
                  className={`mt-4 flex items-center gap-2.5 rounded-[4px] border bg-[#252729] p-3.5 ${
                    isAppConnected
                      ? 'border-[#60A5FA]/35'
                      : 'border-[#FF7675]/35'
                  }`}
                >
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      isAppConnected ? 'bg-[#60A5FA]' : 'bg-[#FF7675]'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[11px] font-bold tracking-[0.5px] ${
                        isAppConnected ? 'text-[#60A5FA]' : 'text-[#FF7675]'
                      }`}
                    >
                      {isAppConnected ? 'BROKER TERHUBUNG' : 'BROKER TERPUTUS'}
                    </div>
                    <div className="truncate text-[11px] text-[#D1D3D6]">
                      {brokerHost}:{brokerPort} · {protocolLabel}
                    </div>
                    {isAppConnected && (
                      <div className="mt-0.5 text-[11px] text-[#8C8F94]">
                        {isDeviceOnline
                          ? 'ESP32 online'
                          : 'Broker aktif · menunggu heartbeat ESP32'}
                      </div>
                    )}
                  </div>
                </div>

                {/* Koneksi Broker Section */}
                <div className="mt-4 rounded-[4px] border border-[#2B2D2F] bg-[#1D2023] p-3.5">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="text-[14px] font-bold text-white">
                      Koneksi Broker
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                        Broker host
                      </label>
                      <input
                        type="text"
                        value={brokerHost}
                        onChange={(e) => setBrokerHost(e.target.value)}
                        className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[13px] text-white focus:border-[#60A5FA] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                        Transport
                      </label>
                      <select
                        value={transport}
                        onChange={(e) => {
                          const next = e.target.value as MqttTransport;
                          setTransport(next);
                          setBrokerPort(
                            next === 'wss'
                              ? '8084'
                              : next === 'ws'
                              ? '8083'
                              : next === 'mqttTls'
                              ? '8883'
                              : '1883'
                          );
                        }}
                        className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[13px] text-white focus:border-[#60A5FA] focus:outline-none"
                      >
                        <option value="wss">WebSocket Secure (WSS)</option>
                        <option value="ws">WebSocket (WS)</option>
                        <option value="mqttTls">MQTT over TLS</option>
                        <option value="mqtt">MQTT TCP (tanpa TLS)</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                          Port
                        </label>
                        <input
                          type="text"
                          value={brokerPort}
                          onChange={(e) => setBrokerPort(e.target.value)}
                          className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[13px] text-white focus:border-[#60A5FA] focus:outline-none"
                        />
                      </div>
                      {(transport === 'wss' || transport === 'ws') && (
                        <div>
                          <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                            WebSocket path
                          </label>
                          <input
                            type="text"
                            value={wsPath}
                            onChange={(e) => setWsPath(e.target.value)}
                            className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[13px] text-white focus:border-[#60A5FA] focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                        Client ID
                      </label>
                      <input
                        type="text"
                        value={clientIdInput}
                        onChange={(e) => setClientIdInput(e.target.value)}
                        className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[13px] text-white focus:border-[#60A5FA] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] leading-[1.4] text-[#8C8F94]">
                      Preset EMQX: WSS · port 8084 · path /mqtt. Gunakan Client ID unik untuk setiap aplikasi.
                    </p>
                  </div>
                </div>

                {/* Autentikasi Section */}
                <div className="mt-3.5 rounded-[4px] border border-[#2B2D2F] bg-[#1D2023] p-3.5">
                  <div className="mb-3 text-[14px] font-bold text-white">
                    Autentikasi
                  </div>
                  <div className="space-y-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                        Username
                      </label>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Opsional"
                        className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[13px] text-white placeholder:text-[#686C72] focus:border-[#60A5FA] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                        Password
                      </label>
                      <div className="flex items-center rounded-[4px] border border-[#3A3C3E] bg-[#252729]">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full bg-transparent px-3 py-2 text-[13px] text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="px-2.5 text-[11px] text-[#8C8F94] hover:text-white"
                        >
                          {showPassword ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mapbox 3D Navigation Token Section */}
                <div className="mt-3.5 rounded-[4px] border border-[#2B2D2F] bg-[#1D2023] p-3.5">
                  <div className="mb-2 text-[14px] font-bold text-white">
                    Mapbox 3D Navigation
                  </div>
                  <label className="mb-1 block text-[11px] text-[#B5B8BD]">
                    Mapbox Public Token (pk.ey...)
                  </label>
                  <input
                    type="text"
                    value={mapboxToken}
                    onChange={(e) => setMapboxToken(e.target.value)}
                    placeholder="pk.eyJ1..."
                    className="w-full rounded-[4px] border border-[#3A3C3E] bg-[#252729] px-3 py-2 text-[12px] text-white placeholder:text-[#686C72] focus:border-[#60A5FA] focus:outline-none"
                  />
                  <p className="mt-1.5 text-[11px] leading-[1.4] text-[#8C8F94]">
                    Digunakan untuk peta 3D dark building, pencarian lokasi, dan live turn-by-turn navigation Free Plan.
                  </p>
                </div>

                {setupFeedback && (
                  <div className="mt-3 rounded-[4px] border border-[#60A5FA]/35 bg-[#60A5FA]/10 px-3 py-2 text-[11px] text-[#60A5FA]">
                    {setupFeedback}
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        window.localStorage.setItem(
                          MAPBOX_TOKEN_STORAGE_KEY,
                          mapboxToken.trim()
                        );
                      } catch {
                        // ignore storage error
                      }
                      setSetupFeedback('Pengaturan MQTT & Mapbox tersimpan');
                      window.setTimeout(() => setSetupFeedback(null), 2400);
                    }}
                    className="h-11 rounded-[4px] border border-[#45484D] text-[13px] font-semibold text-white hover:bg-white/5"
                  >
                    Simpan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAppConnected(true);
                      setSetupFeedback('Broker MQTT berhasil terhubung');
                      window.setTimeout(() => {
                        setSetupFeedback(null);
                        setActiveNav(0);
                      }, 700);
                    }}
                    className="h-11 rounded-[4px] bg-white text-[13px] font-semibold text-[#161719] hover:bg-zinc-200"
                  >
                    {isAppConnected ? 'Reconnect' : 'Connect'}
                  </button>
                </div>

                {isAppConnected && (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsAppConnected(false)}
                      className="mt-2 w-full py-2 text-center text-[12px] font-medium text-[#FF7675]"
                    >
                      Putuskan koneksi
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveNav(0)}
                      className="mt-1 h-11 w-full rounded-[4px] border border-[#60A5FA] text-[13px] font-semibold text-[#60A5FA] hover:bg-[#60A5FA]/10"
                    >
                      Buka Kontrol Unit
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* _buildBottomNavBar */}
          <div className="relative z-20 border-t-[0.5px] border-[#232527] bg-[#161719]">
            <div className="grid h-[60px] grid-cols-4 items-center">
              {[
                {
                  label: 'Vehicle',
                  icon: (
                    <svg
                      className="h-[22px] w-[24px]"
                      viewBox="0 0 24 22"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 15l1.5-6L8 5h8l2.5 4L20 15H4Z" />
                      <line x1="5.5" y1="10" x2="18.5" y2="10" />
                      <line x1="6" y1="15" x2="6" y2="17.5" />
                      <line x1="18" y1="15" x2="18" y2="17.5" />
                    </svg>
                  ),
                },
                {
                  label: 'Map',
                  icon: (
                    <svg
                      className="h-[22px] w-[24px]"
                      viewBox="0 0 24 22"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3 6l6-2 6 2.5 6-2v12.5l-6 2-6-2.5-6 2V6Z" />
                      <line x1="9" y1="4" x2="9" y2="16.5" />
                      <line x1="15" y1="6.5" x2="15" y2="19" />
                    </svg>
                  ),
                },
                {
                  label: 'Telemetry',
                  icon: (
                    <svg
                      className="h-[22px] w-[24px]"
                      viewBox="0 0 24 22"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="11" r="8.5" />
                      <ellipse cx="12" cy="11" rx="4" ry="8.5" />
                      <line x1="3.5" y1="11" x2="20.5" y2="11" />
                    </svg>
                  ),
                },
                {
                  label: 'Settings',
                  icon: (
                    <svg
                      className="h-[22px] w-[24px]"
                      viewBox="0 0 24 22"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="7.2" r="3.6" />
                      <path d="M5 18.5c0-3 3.1-5.3 7-5.3s7 2.3 7 5.3Z" />
                    </svg>
                  ),
                },
              ].map((item, idx) => {
                const isSelected = activeNav === idx;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setActiveNav(idx)}
                    aria-label={item.label}
                    className={`flex h-[58px] flex-col items-center justify-center transition-colors ${
                      isSelected ? 'text-white' : 'text-[#8C8F94] hover:text-zinc-200'
                    }`}
                  >
                    {item.icon}
                    <span
                      className={`mt-[6px] h-[2.5px] rounded-[1.5px] bg-white transition-all duration-150 ${
                        isSelected ? 'w-[18px]' : 'w-0'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

function SignalBars({ active }: { active: boolean }) {
  const activeColor = '#60A5FA';
  const inactiveColor = '#FF7675';
  const barColor = active ? activeColor : inactiveColor;
  return (
    <svg className="h-[9px] w-[11px]" viewBox="0 0 11 9">
      <rect x="0" y="5.5" width="2.4" height="3.5" rx="0.6" fill={barColor} />
      <rect
        x="3.8"
        y="3"
        width="2.4"
        height="6"
        rx="0.6"
        fill={active ? barColor : '#4B5563'}
      />
      <rect
        x="7.6"
        y="0"
        width="2.4"
        height="9"
        rx="0.6"
        fill={active ? barColor : '#4B5563'}
      />
    </svg>
  );
}

function SpeedometerHeroGauge({
  speedKmh,
  maxSpeedKmh,
  numberColor,
}: {
  speedKmh: number;
  maxSpeedKmh: number;
  numberColor: string;
}) {
  const progress = Math.max(0, Math.min(1, speedKmh / maxSpeedKmh));
  // Center (179, 141), radius 132, start 162.5 deg, sweep 215 deg -> end 17.5 deg
  const arcPath = 'M 53.11 180.69 A 132 132 0 1 1 304.89 180.69';
  const totalArcLength = 495.324;
  const dashOffset = totalArcLength * (1 - progress);

  return (
    <div className="pointer-events-none absolute inset-0 z-[5]">
      <svg
        viewBox="0 0 358 270"
        className="h-full w-full overflow-visible"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <linearGradient
            id="speedoArcGradient"
            x1="0%"
            y1="85%"
            x2="100%"
            y2="15%"
          >
            <stop offset="0%" stopColor="#3B82F6" />
            <stop offset="35%" stopColor="#4F8BFF" />
            <stop offset="70%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#5CE1FF" />
          </linearGradient>
          <filter id="speedoGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="4.5" result="blur" />
          </filter>
        </defs>

        {/* Inactive dark track */}
        <path
          d={arcPath}
          fill="none"
          stroke="#252B36"
          strokeWidth="11"
          strokeLinecap="round"
        />

        {progress > 0.002 && (
          <>
            {/* Ambient cyan-blue glow */}
            <path
              d={arcPath}
              fill="none"
              stroke="#38BDF8"
              strokeOpacity="0.28"
              strokeWidth="15.5"
              strokeLinecap="round"
              strokeDasharray={totalArcLength}
              strokeDashoffset={dashOffset}
              filter="url(#speedoGlow)"
            />
            {/* Active blue-to-cyan gradient arc */}
            <path
              d={arcPath}
              fill="none"
              stroke="url(#speedoArcGradient)"
              strokeWidth="11"
              strokeLinecap="round"
              strokeDasharray={totalArcLength}
              strokeDashoffset={dashOffset}
            />
          </>
        )}
      </svg>

      {/* Large Bebas Neue speed number centered snug inside gauge (position locked) */}
      <div
        className="absolute inset-x-0 flex -translate-y-1/2 justify-center"
        style={{ top: '53%' }}
      >
        <span
          className="font-bebas text-[196px] leading-[0.80] tracking-[-0.02em] tabular-nums"
          style={{ color: numberColor }}
        >
          {speedKmh}
        </span>
      </div>

      {/* Small white KM/H label overlapped above number without pushing it down */}
      <div
        className="pointer-events-none absolute inset-x-0 flex justify-center"
        style={{ top: '20%' }}
      >
        <span className="text-[10.5px] font-bold tracking-[0.06em] text-white">
          KM/H
        </span>
      </div>
    </div>
  );
}

