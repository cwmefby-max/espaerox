import { useEffect, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';

export type VehicleMarkerMode = 'tesla' | 'motor' | 'mobil';

interface ManeuverStep {
  instruction: string;
  direction: 'straight' | 'right' | 'left' | 'slight-right' | 'roundabout' | 'arrive';
  distanceMeters: number;
  location: [number, number]; // [lng, lat]
  cumulativeEndMeters: number;
}

interface SearchPlaceResult {
  id: string;
  name: string;
  fullName: string;
  center: [number, number];
}

interface Tesla3DNavMapProps {
  mapboxToken: string;
  espDistanceLabel: string;
  rangeTextColorClass: string;
  markerMode: VehicleMarkerMode;
  onChangeMarkerMode: (mode: VehicleMarkerMode) => void;
  onOpenSettings: () => void;
  isRelayOn: boolean;
}

const DEFAULT_ORIGIN: [number, number] = [111.0397185, -6.742284]; // Randukuning, Pati
const DEFAULT_DEST: [number, number] = [111.0379, -6.7559]; // Alun-Alun Kota Pati
const NAV_DEFAULT_ZOOM = 20.0;
const NAV_DEFAULT_PITCH = 66;

function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function bearingDeg(a: [number, number], b: [number, number]): number {
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function lerpAngleDeg(from: number, to: number, t: number): number {
  const diff = ((((to - from) % 360) + 540) % 360) - 180;
  return (from + diff * t + 360) % 360;
}

interface RouteTrack {
  coords: Array<[number, number]>;
  cumulativeMeters: number[];
  totalMeters: number;
}

function buildRouteTrack(coords: Array<[number, number]>): RouteTrack {
  if (coords.length === 0) {
    return { coords: [DEFAULT_ORIGIN], cumulativeMeters: [0], totalMeters: 0 };
  }
  const cumulativeMeters: number[] = [0];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += haversineMeters(coords[i - 1], coords[i]);
    cumulativeMeters.push(acc);
  }
  return { coords, cumulativeMeters, totalMeters: acc };
}

function sampleRouteTrack(
  track: RouteTrack,
  distanceMeters: number
): { coord: [number, number]; bearing: number; finished: boolean } {
  const { coords, cumulativeMeters, totalMeters } = track;
  if (coords.length < 2 || totalMeters <= 0) {
    return { coord: coords[0] ?? DEFAULT_ORIGIN, bearing: 165, finished: true };
  }
  if (distanceMeters >= totalMeters) {
    const n = coords.length;
    return {
      coord: coords[n - 1],
      bearing: bearingDeg(coords[n - 2], coords[n - 1]),
      finished: true,
    };
  }
  const d = Math.max(0, distanceMeters);
  let idx = 0;
  while (idx < cumulativeMeters.length - 2 && cumulativeMeters[idx + 1] < d) {
    idx++;
  }
  const segStart = cumulativeMeters[idx];
  const segEnd = cumulativeMeters[idx + 1];
  const segLen = Math.max(1e-4, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (d - segStart) / segLen));
  const a = coords[idx];
  const b = coords[idx + 1];
  const coord: [number, number] = [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];
  // Look ~18 meters ahead along route for smooth corner preview bearing
  const lookSampleDist = Math.min(totalMeters, d + 18);
  let lookIdx = idx;
  while (
    lookIdx < cumulativeMeters.length - 2 &&
    cumulativeMeters[lookIdx + 1] < lookSampleDist
  ) {
    lookIdx++;
  }
  const lStart = cumulativeMeters[lookIdx];
  const lEnd = cumulativeMeters[lookIdx + 1];
  const lLen = Math.max(1e-4, lEnd - lStart);
  const lt = Math.max(0, Math.min(1, (lookSampleDist - lStart) / lLen));
  const la = coords[lookIdx];
  const lb = coords[lookIdx + 1];
  const lookPt: [number, number] = [
    la[0] + (lb[0] - la[0]) * lt,
    la[1] + (lb[1] - la[1]) * lt,
  ];
  const brg =
    haversineMeters(coord, lookPt) > 0.5
      ? bearingDeg(coord, lookPt)
      : bearingDeg(a, b);
  return { coord, bearing: brg, finished: false };
}

/** Build a true 3D-extrudable Mapbox navigation chevron GeoJSON FeatureCollection oriented to bearingDeg */
function build3DArrowGeoJson(center: [number, number], bearing: number) {
  const [lng, lat] = center;
  const latRad = (lat * Math.PI) / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLng = Math.max(1e-6, 111320 * Math.cos(latRad));
  const brgRad = (bearing * Math.PI) / 180;

  const toLngLat = (rightM: number, forwardM: number): [number, number] => {
    const eastM = forwardM * Math.sin(brgRad) + rightM * Math.cos(brgRad);
    const northM = forwardM * Math.cos(brgRad) - rightM * Math.sin(brgRad);
    return [lng + eastM / metersPerDegLng, lat + northM / metersPerDegLat];
  };

  // Crisp navigation chevron dimensions (meters) tuned for zoom 19.5 - 21
  const arrowRing: Array<[number, number]> = [
    toLngLat(0, 4.2), // front nose tip
    toLngLat(2.9, -2.8), // right wing tip
    toLngLat(0, -1.2), // rear center notch
    toLngLat(-2.9, -2.8), // left wing tip
    toLngLat(0, 4.2), // close polygon
  ];

  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: { role: 'arrow' },
        geometry: {
          type: 'Polygon' as const,
          coordinates: [arrowRing],
        },
      },
      {
        type: 'Feature' as const,
        properties: { role: 'center' },
        geometry: {
          type: 'Point' as const,
          coordinates: center,
        },
      },
    ],
  };
}

function parseDirection(
  type?: string,
  modifier?: string
): ManeuverStep['direction'] {
  if (type === 'arrive') return 'arrive';
  if (type === 'roundabout' || type === 'rotary') return 'roundabout';
  if (modifier?.includes('left')) return 'left';
  if (modifier?.includes('slight right')) return 'slight-right';
  if (modifier?.includes('right')) return 'right';
  return 'straight';
}

function formatDist(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function ManeuverArrow({ direction }: { direction: ManeuverStep['direction'] }) {
  if (direction === 'right' || direction === 'slight-right') {
    return (
      <svg
        className="h-6 w-6 text-[#60A5FA]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 19v-7a3 3 0 0 1 3-3h6" />
        <path d="M15 5l4 4-4 4" />
      </svg>
    );
  }
  if (direction === 'left') {
    return (
      <svg
        className="h-6 w-6 text-[#60A5FA]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M15 19v-7a3 3 0 0 0-3-3H6" />
        <path d="M9 5L5 9l4 4" />
      </svg>
    );
  }
  if (direction === 'roundabout') {
    return (
      <svg
        className="h-6 w-6 text-[#60A5FA]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 19v-3" />
        <path d="M12 5V2" />
        <path d="M9 5l3-3 3 3" />
      </svg>
    );
  }
  if (direction === 'arrive') {
    return (
      <svg className="h-6 w-6 text-[#60A5FA]" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" />
      </svg>
    );
  }
  return (
    <svg
      className="h-6 w-6 text-[#60A5FA]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 19V5" />
      <path d="M7 10l5-5 5 5" />
    </svg>
  );
}

function buildVehicleMarkerElement(mode: VehicleMarkerMode): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'relative flex items-center justify-center';
  el.style.width = '54px';
  el.style.height = '54px';
  el.style.pointerEvents = 'none';

  const ring = document.createElement('div');
  ring.style.position = 'absolute';
  ring.style.inset = '0';
  ring.style.borderRadius = '9999px';
  ring.style.border = '1.5px solid rgba(96, 165, 250, 0.45)';
  ring.style.background =
    'radial-gradient(circle, rgba(96,165,250,0.22) 0%, rgba(96,165,250,0) 72%)';
  el.appendChild(ring);

  const core = document.createElement('div');
  core.style.position = 'relative';
  core.style.width = '36px';
  core.style.height = '36px';
  core.style.borderRadius = '9999px';
  core.style.background = '#1B1D20';
  core.style.border = '2px solid #60A5FA';
  core.style.boxShadow = '0 0 14px rgba(96, 165, 250, 0.45)';
  core.style.display = 'flex';
  core.style.alignItems = 'center';
  core.style.justifyContent = 'center';

  if (mode === 'motor') {
    const img = document.createElement('img');
    img.src = '/assets/aistudio/on_6c1344e1.png';
    img.alt = 'Motor Marker';
    img.referrerPolicy = 'no-referrer';
    img.style.width = '26px';
    img.style.height = '26px';
    img.style.objectFit = 'contain';
    core.appendChild(img);
  } else {
    core.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="#E5E7EB"><path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/></svg>';
  }

  el.appendChild(core);
  return el;
}

function buildDestinationMarkerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '28px';
  el.style.height = '28px';
  el.style.borderRadius = '9999px';
  el.style.background = '#252729';
  el.style.border = '2.5px solid #60A5FA';
  el.style.boxShadow = '0 0 14px rgba(96, 165, 250, 0.55)';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.innerHTML =
    '<div style="width:8px;height:8px;border-radius:9999px;background:#60A5FA"></div>';
  return el;
}

export default function Tesla3DNavMap({
  mapboxToken,
  espDistanceLabel,
  rangeTextColorClass,
  markerMode,
  onChangeMarkerMode,
  onOpenSettings,
  isRelayOn,
}: Tesla3DNavMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const vehicleMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const styleLoadedRef = useRef(false);
  const currentPosRef = useRef<[number, number]>(DEFAULT_ORIGIN);
  const currentBearingRef = useRef<number>(165);

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchPlaceResult[]>([]);

  const [originCoord, setOriginCoord] = useState<[number, number]>(DEFAULT_ORIGIN);
  const [destCoord, setDestCoord] = useState<[number, number]>(DEFAULT_DEST);
  const [destinationName, setDestinationName] = useState('Alun-Alun Kota Pati');

  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([
    DEFAULT_ORIGIN,
    DEFAULT_DEST,
  ]);
  const [totalRouteMeters, setTotalRouteMeters] = useState(1850);
  const [totalRouteSeconds, setTotalRouteSeconds] = useState(240);
  const [routeSteps, setRouteSteps] = useState<ManeuverStep[]>([
    {
      instruction: 'Menghitung rute Mapbox...',
      direction: 'straight',
      distanceMeters: 400,
      location: DEFAULT_ORIGIN,
      cumulativeEndMeters: 400,
    },
  ]);

  const [isDriving, setIsDriving] = useState(false);
  const [simProgressMeters, setSimProgressMeters] = useState(0);
  const [liveSpeedKmh, setLiveSpeedKmh] = useState(isRelayOn ? 42 : 0);
  const [followCamera, setFollowCamera] = useState(true);

  const followCameraRef = useRef(true);
  const simProgressMetersRef = useRef(0);
  const cameraSnapUntilRef = useRef(0);
  const isDrivingRef = useRef(false);

  useEffect(() => {
    followCameraRef.current = followCamera;
  }, [followCamera]);

  useEffect(() => {
    isDrivingRef.current = isDriving;
  }, [isDriving]);

  const routeTrack = useMemo(() => buildRouteTrack(routeCoords), [routeCoords]);

  const cleanToken = mapboxToken.trim();
  const hasValidToken = cleanToken.startsWith('pk.');

  const updatePuckTransform = (coord: [number, number], bearing: number) => {
    currentPosRef.current = coord;
    currentBearingRef.current = bearing;
    const map = mapRef.current;
    if (map && styleLoadedRef.current) {
      const arrowSrc = map.getSource('nav-arrow-3d-src') as
        | mapboxgl.GeoJSONSource
        | undefined;
      arrowSrc?.setData(build3DArrowGeoJson(coord, bearing));
    }
    vehicleMarkerRef.current?.setLngLat(coord);
    vehicleMarkerRef.current?.setRotation(bearing);
  };

  // Initialize REAL Mapbox Standard 3D Monochrome Night + built-in controls & 3D arrow puck
  useEffect(() => {
    if (!hasValidToken || !mapContainerRef.current) return;

    setMapError(null);
    styleLoadedRef.current = false;
    mapboxgl.accessToken = cleanToken;

    let map: mapboxgl.Map;
    try {
      map = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: 'mapbox://styles/mapbox/standard',
        config: {
          basemap: {
            theme: 'monochrome',
            lightPreset: 'night',
            show3dBuildings: true,
            showPointOfInterestLabels: true,
            showRoadLabels: true,
            showPlaceLabels: true,
            showTransitLabels: true,
          },
        },
        center: DEFAULT_ORIGIN,
        zoom: NAV_DEFAULT_ZOOM,
        pitch: NAV_DEFAULT_PITCH,
        bearing: 165,
        antialias: true,
        attributionControl: false,
      });
    } catch {
      setMapError('Gagal memuat Mapbox GL JS.');
      return;
    }

    mapRef.current = map;

    // Built-in Mapbox 3D Compass + Pitch/Zoom Control
    map.addControl(
      new mapboxgl.NavigationControl({
        visualizePitch: true,
        showCompass: true,
        showZoom: true,
      }),
      'bottom-right'
    );

    // Built-in Mapbox GPS Puck & Heading Tracking Control
    const geolocateControl = new mapboxgl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
      showUserHeading: true,
      showAccuracyCircle: true,
    });
    geolocateControl.on('geolocate', (pos: GeolocationPosition) => {
      const lng = pos.coords.longitude;
      const lat = pos.coords.latitude;
      const nextCoord: [number, number] = [lng, lat];
      const nextBrg =
        pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
          ? pos.coords.heading
          : currentBearingRef.current;
      setOriginCoord(nextCoord);
      setFollowCamera(true);
      followCameraRef.current = true;
      updatePuckTransform(nextCoord, nextBrg);
      if (!isDrivingRef.current) {
        map.easeTo({
          center: nextCoord,
          bearing: nextBrg,
          zoom: NAV_DEFAULT_ZOOM,
          pitch: NAV_DEFAULT_PITCH,
          padding: { top: 100, bottom: 130, left: 0, right: 0 },
          duration: 500,
        });
      }
    });
    map.addControl(geolocateControl, 'bottom-right');

    // Built-in Mapbox Metric Scale Control
    map.addControl(
      new mapboxgl.ScaleControl({ maxWidth: 78, unit: 'metric' }),
      'bottom-left'
    );

    map.on('dragstart', (e) => {
      if (e.originalEvent) {
        followCameraRef.current = false;
        setFollowCamera(false);
      }
    });
    map.on('pitchstart', (e) => {
      if (e.originalEvent) {
        followCameraRef.current = false;
        setFollowCamera(false);
      }
    });

    map.on('style.load', () => {
      styleLoadedRef.current = true;
      setMapReady(true);

      // Enforce Mapbox Standard Monochrome Night 3D architecture
      try {
        map.setConfigProperty('basemap', 'theme', 'monochrome');
        map.setConfigProperty('basemap', 'lightPreset', 'night');
        map.setConfigProperty('basemap', 'show3dBuildings', true);
        map.setConfigProperty('basemap', 'showPointOfInterestLabels', true);
        map.setConfigProperty('basemap', 'showRoadLabels', true);
      } catch {
        // Config already applied via initial MapOptions.config
      }

      // Built-in Mapbox 3D DEM Terrain
      try {
        if (!map.getSource('mapbox-dem')) {
          map.addSource('mapbox-dem', {
            type: 'raster-dem',
            url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
            tileSize: 512,
            maxzoom: 14,
          });
          map.setTerrain({ source: 'mapbox-dem', exaggeration: 1.05 });
        }
      } catch {
        // Ignore terrain setup errors
      }

      // Slot-aware Mapbox Directions route layers with emissive night lighting
      if (!map.getSource('nav-route')) {
        map.addSource('nav-route', {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: routeCoords,
            },
          },
        });
      }

      if (!map.getLayer('nav-route-glow')) {
        map.addLayer({
          id: 'nav-route-glow',
          type: 'line',
          slot: 'middle',
          source: 'nav-route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#3B82F6',
            'line-width': 13,
            'line-opacity': 0.36,
            'line-blur': 4,
            'line-emissive-strength': 1.0,
          },
        });
      }

      if (!map.getLayer('nav-route-core')) {
        map.addLayer({
          id: 'nav-route-core',
          type: 'line',
          slot: 'middle',
          source: 'nav-route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#60A5FA',
            'line-width': 5.6,
            'line-opacity': 0.98,
            'line-emissive-strength': 1.0,
          },
        });
      }

      // Built-in WebGL 3D Extruded Mapbox Navigation Arrow Puck
      if (!map.getSource('nav-arrow-3d-src')) {
        map.addSource('nav-arrow-3d-src', {
          type: 'geojson',
          data: build3DArrowGeoJson(currentPosRef.current, currentBearingRef.current),
        });
      }

      if (!map.getLayer('nav-arrow-3d-halo')) {
        map.addLayer({
          id: 'nav-arrow-3d-halo',
          type: 'circle',
          slot: 'top',
          source: 'nav-arrow-3d-src',
          filter: ['==', ['get', 'role'], 'center'],
          layout: {
            visibility: markerMode === 'tesla' ? 'visible' : 'none',
          },
          paint: {
            'circle-radius': 22,
            'circle-color': '#3B82F6',
            'circle-opacity': 0.22,
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#60A5FA',
            'circle-stroke-opacity': 0.55,
            'circle-emissive-strength': 1.0,
            'circle-pitch-alignment': 'map',
          },
        });
      }

      if (!map.getLayer('nav-arrow-3d')) {
        map.addLayer({
          id: 'nav-arrow-3d',
          type: 'fill-extrusion',
          slot: 'top',
          source: 'nav-arrow-3d-src',
          filter: ['==', ['get', 'role'], 'arrow'],
          layout: {
            visibility: markerMode === 'tesla' ? 'visible' : 'none',
          },
          paint: {
            'fill-extrusion-color': '#60A5FA',
            'fill-extrusion-height': 3.4,
            'fill-extrusion-base': 0.35,
            'fill-extrusion-opacity': 0.98,
            'fill-extrusion-emissive-strength': 1.0,
            'fill-extrusion-vertical-gradient': true,
          },
        });
      }

      if (markerMode !== 'tesla') {
        vehicleMarkerRef.current = new mapboxgl.Marker({
          element: buildVehicleMarkerElement(markerMode),
          pitchAlignment: 'map',
          rotationAlignment: 'map',
        })
          .setLngLat(currentPosRef.current)
          .setRotation(currentBearingRef.current)
          .addTo(map);
      }

      destMarkerRef.current = new mapboxgl.Marker({
        element: buildDestinationMarkerElement(),
      })
        .setLngLat(DEFAULT_DEST)
        .addTo(map);
    });

    map.on('error', (e) => {
      if (e?.error?.message?.toLowerCase().includes('access token')) {
        setMapError('Public token Mapbox ditolak. Periksa token di Settings.');
      }
    });

    return () => {
      vehicleMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      vehicleMarkerRef.current = null;
      destMarkerRef.current = null;
      mapRef.current = null;
      styleLoadedRef.current = false;
      setMapReady(false);
      map.remove();
    };
  }, [hasValidToken, cleanToken]);

  // Swap between 3D Mapbox Arrow Puck and custom Motor / Mobil marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;

    const showArrow = markerMode === 'tesla';
    try {
      if (map.getLayer('nav-arrow-3d')) {
        map.setLayoutProperty('nav-arrow-3d', 'visibility', showArrow ? 'visible' : 'none');
      }
      if (map.getLayer('nav-arrow-3d-halo')) {
        map.setLayoutProperty(
          'nav-arrow-3d-halo',
          'visibility',
          showArrow ? 'visible' : 'none'
        );
      }
    } catch {
      // Ignore if layer not yet mounted
    }

    vehicleMarkerRef.current?.remove();
    vehicleMarkerRef.current = null;

    if (!showArrow) {
      vehicleMarkerRef.current = new mapboxgl.Marker({
        element: buildVehicleMarkerElement(markerMode),
        pitchAlignment: 'map',
        rotationAlignment: 'map',
      })
        .setLngLat(currentPosRef.current)
        .setRotation(currentBearingRef.current)
        .addTo(map);
    }
  }, [markerMode, mapReady]);

  // Fetch REAL Mapbox Directions API route whenever origin/destination changes
  useEffect(() => {
    if (!hasValidToken) return;
    let cancelled = false;

    async function loadDirections() {
      try {
        const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${originCoord[0]},${originCoord[1]};${destCoord[0]},${destCoord[1]}?alternatives=false&geometries=geojson&overview=full&steps=true&language=id&access_token=${encodeURIComponent(
          cleanToken
        )}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();
        const route = data?.routes?.[0];
        if (!route || cancelled) return;

        const coords: Array<[number, number]> =
          route.geometry?.coordinates ?? [originCoord, destCoord];
        const stepsRaw: Array<Record<string, unknown>> =
          route.legs?.[0]?.steps ?? [];

        let cumulative = 0;
        const parsedSteps: ManeuverStep[] = stepsRaw.map((st) => {
          const dist = Number(st.distance ?? 0);
          cumulative += dist;
          const maneuver = (st.maneuver ?? {}) as Record<string, unknown>;
          const loc = (maneuver.location as [number, number]) ?? originCoord;
          return {
            instruction: String(maneuver.instruction ?? 'Ikuti jalur'),
            direction: parseDirection(
              maneuver.type as string | undefined,
              maneuver.modifier as string | undefined
            ),
            distanceMeters: dist,
            location: loc,
            cumulativeEndMeters: cumulative,
          };
        });

        if (cancelled) return;
        setRouteCoords(coords);
        setTotalRouteMeters(Number(route.distance ?? 1000));
        setTotalRouteSeconds(Number(route.duration ?? 120));
        if (parsedSteps.length > 0) {
          setRouteSteps(parsedSteps);
        }
        simProgressMetersRef.current = 0;
        setSimProgressMeters(0);

        const initialBearing =
          coords.length >= 2 ? bearingDeg(coords[0], coords[1]) : 0;
        updatePuckTransform(coords[0], initialBearing);
        destMarkerRef.current?.setLngLat(coords[coords.length - 1]);

        if (mapRef.current && styleLoadedRef.current) {
          const src = mapRef.current.getSource('nav-route') as
            | mapboxgl.GeoJSONSource
            | undefined;
          src?.setData({
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: coords,
            },
          });
          if (followCameraRef.current) {
            mapRef.current.easeTo({
              center: coords[0],
              bearing: initialBearing,
              pitch: NAV_DEFAULT_PITCH,
              zoom: NAV_DEFAULT_ZOOM,
              padding: { top: 100, bottom: 130, left: 0, right: 0 },
              duration: 750,
            });
          }
        }
      } catch {
        // Keep fallback straight line on transient network error
      }
    }

    void loadDirections();
    return () => {
      cancelled = true;
    };
  }, [originCoord, destCoord, cleanToken, hasValidToken]);

  // Sync GeoJSON source when style loads after directions
  useEffect(() => {
    if (!mapReady || !mapRef.current || !styleLoadedRef.current) return;
    const src = mapRef.current.getSource('nav-route') as
      | mapboxgl.GeoJSONSource
      | undefined;
    src?.setData({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: routeCoords,
      },
    });
  }, [mapReady, routeCoords]);

  // Continuous 60fps polyline navigation with frame-locked camera tracking (jumpTo)
  useEffect(() => {
    if (!isDriving || routeTrack.totalMeters <= 1) {
      if (!isDriving) setLiveSpeedKmh(0);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let lastHudSyncTs = 0;
    cameraSnapUntilRef.current = performance.now() + 450;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      // Realistic scooter cruise speed ~46-54 km/h (~13.5 m/s) with smooth variation
      const speedMps = 13.5 + 1.8 * Math.sin(now * 0.0012);
      const nextDist = Math.min(
        routeTrack.totalMeters,
        simProgressMetersRef.current + speedMps * dtSec
      );
      simProgressMetersRef.current = nextDist;

      const sample = sampleRouteTrack(routeTrack, nextDist);
      const smoothBearing = lerpAngleDeg(
        currentBearingRef.current,
        sample.bearing,
        Math.min(1, dtSec * 6.5)
      );

      updatePuckTransform(sample.coord, smoothBearing);

      const map = mapRef.current;
      if (followCameraRef.current && map) {
        const isSnapping = now < cameraSnapUntilRef.current;
        const snapCamera: mapboxgl.CameraOptions = {
          center: sample.coord,
          bearing: smoothBearing,
          padding: { top: 100, bottom: 130, left: 0, right: 0 },
        };
        if (isSnapping) {
          const curZoom = map.getZoom();
          const curPitch = map.getPitch();
          snapCamera.zoom = curZoom + (NAV_DEFAULT_ZOOM - curZoom) * Math.min(1, dtSec * 8);
          snapCamera.pitch = curPitch + (NAV_DEFAULT_PITCH - curPitch) * Math.min(1, dtSec * 8);
        }
        map.jumpTo(snapCamera);
      }

      if (now - lastHudSyncTs >= 180 || sample.finished) {
        lastHudSyncTs = now;
        setSimProgressMeters(nextDist);
        setLiveSpeedKmh(sample.finished ? 0 : Math.round(speedMps * 3.6));
      }

      if (sample.finished) {
        setIsDriving(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isDriving, routeTrack]);

  // Real Mapbox Geocoding Places Search
  const handleSearchPlaces = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || !hasValidToken) {
      setSearchResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const center = currentPosRef.current ?? DEFAULT_ORIGIN;
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
        trimmed
      )}.json?access_token=${encodeURIComponent(
        cleanToken
      )}&limit=5&language=id&proximity=${center[0]},${center[1]}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const json = await res.json();
      const features: Array<Record<string, unknown>> = json?.features ?? [];
      const mapped: SearchPlaceResult[] = features
        .filter((f) => Array.isArray(f.center) && (f.center as number[]).length >= 2)
        .map((f, idx) => {
          const full = String(f.place_name ?? trimmed);
          const c = f.center as [number, number];
          return {
            id: String(f.id ?? idx),
            name: full.split(',')[0]?.trim() || trimmed,
            fullName: full,
            center: [c[0], c[1]],
          };
        });
      setSearchResults(mapped);
    } catch {
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  // Compute remaining distance, ETA, and current real Mapbox turn step
  const routeProgressRatio =
    routeTrack.totalMeters > 0
      ? Math.min(1, simProgressMeters / routeTrack.totalMeters)
      : 0;
  const traveledMeters = totalRouteMeters * routeProgressRatio;
  const remainingMeters = Math.max(20, totalRouteMeters - traveledMeters);
  const remainingSeconds = Math.max(
    30,
    totalRouteSeconds * (1 - routeProgressRatio)
  );
  const remainingMinutes = Math.max(1, Math.ceil(remainingSeconds / 60));

  const etaFormatted = useMemo(() => {
    const eta = new Date(Date.now() + remainingSeconds * 1000);
    return eta.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }, [remainingSeconds]);

  const activeManeuver = useMemo(() => {
    const currCoord = sampleRouteTrack(routeTrack, simProgressMeters).coord;
    for (let i = 0; i < routeSteps.length; i++) {
      if (traveledMeters < routeSteps[i].cumulativeEndMeters) {
        const nextStep = routeSteps[i + 1] ?? routeSteps[i];
        const distToTurn = Math.max(
          15,
          haversineMeters(currCoord, nextStep.location)
        );
        return {
          primary: routeSteps[i],
          upcoming: routeSteps[i + 1] ?? null,
          distanceToTurn: distToTurn,
        };
      }
    }
    const last = routeSteps[routeSteps.length - 1];
    return {
      primary: last,
      upcoming: null,
      distanceToTurn: remainingMeters,
    };
  }, [routeSteps, routeTrack, simProgressMeters, traveledMeters, remainingMeters]);

  const recenterCameraNow = () => {
    followCameraRef.current = true;
    setFollowCamera(true);
    cameraSnapUntilRef.current = performance.now() + 450;
    const map = mapRef.current;
    if (map && !isDrivingRef.current) {
      map.easeTo({
        center: currentPosRef.current,
        bearing: currentBearingRef.current,
        zoom: NAV_DEFAULT_ZOOM,
        pitch: NAV_DEFAULT_PITCH,
        padding: { top: 100, bottom: 130, left: 0, right: 0 },
        duration: 500,
      });
    }
  };

  const cycleMarkerMode = () => {
    const order: VehicleMarkerMode[] = ['tesla', 'motor', 'mobil'];
    const next = order[(order.indexOf(markerMode) + 1) % order.length];
    onChangeMarkerMode(next);
  };

  return (
    <div className="mapbox-nav-shell relative flex-1 overflow-hidden bg-[#161719]">
      {/* Wrapper prevents .mapboxgl-map { position: relative } from pushing overlay HUD off-screen */}
      {hasValidToken ? (
        <div className="absolute inset-0">
          <div ref={mapContainerRef} className="h-full w-full" />
        </div>
      ) : (
        <div className="flex h-full flex-col items-center justify-center px-6 text-center">
          <p className="text-sm font-bold text-white">Token Mapbox Diperlukan</p>
          <p className="mt-1 text-xs text-[#8C8F94]">
            Masukkan Mapbox Public Token (pk.ey...) di halaman Settings.
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="mt-4 rounded-[4px] bg-white px-4 py-2 text-xs font-bold text-[#161719]"
          >
            Buka Settings
          </button>
        </div>
      )}

      {/* Top Turn-by-Turn Guidance & Mapbox Search Card — Pinned above 3D Map */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 px-3 pt-3">
        <div className="pointer-events-auto rounded-[6px] border border-[#2E3136] bg-[#1D1F22]/[0.95] px-3 py-2.5 shadow-lg backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] border border-[#32353B] bg-[#252729]">
              <ManeuverArrow direction={activeManeuver.primary.direction} />
            </div>

            <div className="min-w-0 flex-1">
              <div className="text-[17px] font-bold leading-tight text-white tabular-nums">
                {formatDist(activeManeuver.distanceToTurn)}
              </div>
              <div className="mt-0.5 truncate text-[12px] font-medium text-[#D1D3D6]">
                {activeManeuver.primary.instruction}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Cari tujuan"
              title="Cari tujuan (Mapbox Geocoding)"
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border bg-[#252729] transition-colors ${
                searchOpen
                  ? 'border-[#60A5FA] text-[#60A5FA]'
                  : 'border-[#32353B] text-white hover:border-[#60A5FA] hover:text-[#60A5FA]'
              }`}
            >
              {searchOpen ? (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                </svg>
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
                </svg>
              )}
            </button>
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-[#2B2D31] pt-1.5 text-[11px]">
            <span className="truncate text-[#8C8F94]">
              {activeManeuver.upcoming
                ? `Kemudian · ${activeManeuver.upcoming.instruction}`
                : `Tujuan · ${destinationName}`}
            </span>
            <span className={`shrink-0 pl-2 font-bold tabular-nums ${rangeTextColorClass}`}>
              ESP {espDistanceLabel}
            </span>
          </div>

          {/* Real Mapbox Geocoding Search Input */}
          {searchOpen && (
            <div className="mt-2 border-t border-[#2B2D31] pt-2">
              <div className="flex h-9 items-center rounded-[4px] border border-[#32353B] bg-[#161719] px-2.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void handleSearchPlaces(searchQuery);
                    }
                  }}
                  placeholder="Cari alamat / tempat asli (Mapbox)..."
                  className="w-full bg-transparent text-[12px] text-white placeholder:text-[#6D7177] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchPlaces(searchQuery)}
                  className="ml-2 text-[11px] font-semibold text-[#60A5FA]"
                >
                  {isSearching ? '...' : 'Cari'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Real Mapbox Geocoding Autocomplete Results */}
        {searchOpen && searchResults.length > 0 && (
          <div className="pointer-events-auto mt-1.5 max-h-44 overflow-y-auto rounded-[6px] border border-[#2E3136] bg-[#1D1F22]/[0.98] shadow-xl">
            {searchResults.map((place) => (
              <button
                key={place.id}
                type="button"
                onClick={() => {
                  const currentLoc = currentPosRef.current ?? originCoord;
                  setOriginCoord(currentLoc);
                  setDestCoord(place.center);
                  setDestinationName(place.name);
                  setSearchResults([]);
                  setSearchOpen(false);
                  followCameraRef.current = true;
                  setFollowCamera(true);
                  setIsDriving(true);
                }}
                className="flex w-full items-start gap-2.5 border-b border-[#2A2C30] px-3 py-2 text-left last:border-b-0 hover:bg-[#252729]"
              >
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#60A5FA]"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" />
                </svg>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold text-white">
                    {place.name}
                  </div>
                  <div className="truncate text-[10.5px] text-[#8C8F94]">
                    {place.fullName}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Left Floating Speed & Marker Selector Readout — Neutral Charcoal Card */}
      <div className="absolute bottom-[92px] left-3 z-20 flex items-end gap-2">
        <div className="pointer-events-none rounded-[6px] border border-[#2E3136] bg-[#1D1F22]/[0.92] px-3 py-2 shadow-lg backdrop-blur-md">
          <div className="flex items-baseline gap-1">
            <span
              className="text-[36px] leading-[0.86] text-white tabular-nums"
              style={{ fontFamily: "'Bebas Neue', sans-serif" }}
            >
              {liveSpeedKmh}
            </span>
            <span className="text-[10px] font-bold tracking-wider text-[#60A5FA]">
              KM/H
            </span>
          </div>
          <div className="mt-1 text-[9.5px] font-semibold text-[#8C8F94]">
            {markerMode === 'tesla'
              ? 'PANAH 3D'
              : markerMode === 'motor'
              ? 'MOTOR'
              : 'MOBIL'}{' '}
            · MAPBOX 3D
          </div>
        </div>

        <button
          type="button"
          onClick={cycleMarkerMode}
          title="Ganti ikon navigasi (Panah 3D Mapbox / Motor / Mobil)"
          className="flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#2E3136] bg-[#1D1F22]/[0.92] text-[#60A5FA] shadow-lg backdrop-blur-md transition-colors hover:border-[#60A5FA]"
        >
          {markerMode === 'tesla' ? (
            <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z" />
            </svg>
          ) : markerMode === 'motor' ? (
            <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19.44 9.03L15.41 5H11v2h3.59l2 2H5c-2.8 0-5 2.2-5 5s2.2 5 5 5c2.46 0 4.45-1.69 4.9-4h1.65l2.77-2.77c-.21.54-.32 1.14-.32 1.77 0 2.8 2.2 5 5 5s5-2.2 5-5c0-2.65-1.97-4.77-4.56-4.97zM7.82 15C7.4 16.15 6.28 17 5 17c-1.63 0-3-1.37-3-3s1.37-3 3-3c1.28 0 2.4.85 2.82 2H5v2h2.82zM19 17c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z" />
            </svg>
          ) : (
            <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z" />
            </svg>
          )}
        </button>

        <button
          type="button"
          onClick={recenterCameraNow}
          title={followCamera ? 'Kamera mengikuti marker' : 'Pusatkan kamera ke marker'}
          className={`flex h-9 w-9 items-center justify-center rounded-[6px] border bg-[#1D1F22]/[0.92] shadow-lg backdrop-blur-md transition-colors ${
            followCamera
              ? 'border-[#60A5FA] text-[#60A5FA]'
              : 'border-[#2E3136] text-white hover:border-[#60A5FA]'
          }`}
        >
          <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm8.94 3A8.994 8.994 0 0 0 13 3.06V1h-2v2.06A8.994 8.994 0 0 0 3.06 11H1v2h2.06A8.994 8.994 0 0 0 11 20.94V23h2v-2.06A8.994 8.994 0 0 0 20.94 13H23v-2h-2.06zM12 19c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z" />
          </svg>
        </button>
      </div>

      {mapError && (
        <div className="absolute inset-x-3 top-28 z-20 rounded-[6px] border border-[#FF7675]/40 bg-[#252729] px-3 py-2 text-[11px] text-[#FF7675]">
          {mapError}
        </div>
      )}

      {/* Bottom Trip ETA & Start Simulation Dock — Neutral Charcoal Card */}
      <div className="absolute inset-x-3 bottom-3 z-20">
        <div className="rounded-[6px] border border-[#2E3136] bg-[#1D1F22]/[0.95] px-3.5 py-2.5 shadow-xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[17px] font-bold text-[#60A5FA] tabular-nums">
                  {remainingMinutes} mnt
                </span>
                <span className="text-[12px] text-[#8C8F94] tabular-nums">
                  · {formatDist(remainingMeters)} · tiba {etaFormatted}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-[#D1D3D6]">
                {destinationName}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (!isDriving && simProgressMetersRef.current >= routeTrack.totalMeters - 1) {
                  simProgressMetersRef.current = 0;
                  setSimProgressMeters(0);
                }
                followCameraRef.current = true;
                setFollowCamera(true);
                cameraSnapUntilRef.current = performance.now() + 450;
                setIsDriving((v) => !v);
              }}
              className={`shrink-0 rounded-[4px] px-3.5 py-2 text-[12px] font-bold transition-colors ${
                isDriving
                  ? 'border border-[#3A3D42] bg-[#252729] text-[#60A5FA]'
                  : 'bg-white text-[#161719] hover:bg-zinc-200'
              }`}
            >
              {isDriving ? 'Pause' : 'Simulasi'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

