import React, { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import dartMainSource from '../../lib/main.dart?raw';
import dartMqttSource from '../../lib/mqtt_service.dart?raw';
import dartSetupSource from '../../lib/mqtt_setup_page.dart?raw';
import pubspecSource from '../../pubspec.yaml?raw';
import manifestSource from '../../android/app/src/main/AndroidManifest.xml?raw';
import workflowSource from '../../.github/workflows/build-apk.yml?raw';
import type { UnitControlKey } from './VehiclePhonePreview';

interface DartCodePanelProps {
  onSelectControlLine?: (key: UnitControlKey) => void;
  lastMqttLog?: string | null;
}

type FileTabId = 'main' | 'mqtt' | 'setup' | 'pubspec' | 'manifest' | 'workflow';

const FILE_TABS: Array<{
  id: FileTabId;
  label: string;
  path: string;
  downloadName: string;
  content: string;
}> = [
  {
    id: 'main',
    label: 'lib/main.dart',
    path: 'lib/main.dart',
    downloadName: 'main.dart',
    content: dartMainSource,
  },
  {
    id: 'mqtt',
    label: 'lib/mqtt_service.dart',
    path: 'lib/mqtt_service.dart',
    downloadName: 'mqtt_service.dart',
    content: dartMqttSource,
  },
  {
    id: 'setup',
    label: 'lib/mqtt_setup_page.dart',
    path: 'lib/mqtt_setup_page.dart',
    downloadName: 'mqtt_setup_page.dart',
    content: dartSetupSource,
  },
  {
    id: 'pubspec',
    label: 'pubspec.yaml',
    path: 'pubspec.yaml',
    downloadName: 'pubspec.yaml',
    content: pubspecSource,
  },
  {
    id: 'manifest',
    label: 'AndroidManifest.xml',
    path: 'android/app/src/main/AndroidManifest.xml',
    downloadName: 'AndroidManifest.xml',
    content: manifestSource,
  },
  {
    id: 'workflow',
    label: 'build-apk.yml',
    path: '.github/workflows/build-apk.yml',
    downloadName: 'build-apk.yml',
    content: workflowSource,
  },
];

const WIRING_MAP: Array<{
  key: UnitControlKey;
  label: string;
  topic: string;
  rule: string;
}> = [
  {
    key: 'alarm',
    label: 'Alarm (Lonceng Kiri Atas)',
    topic: "iot/alarm · 'TRIGGER'",
    rule: 'Aktif saat ESP32 online · 30x blink',
  },
  {
    key: 'lock',
    label: '1. Lock / Unlock',
    topic: "iot/lock · 'LOCKED'/'UNLOCK'",
    rule: 'Aktif saat Power OFF & ESP32 online',
  },
  {
    key: 'seat',
    label: '2. Seat',
    topic: "iot/seat · 'TRIGGER'",
    rule: 'Aktif saat Power OFF · 3s preview',
  },
  {
    key: 'call',
    label: '3. Call',
    topic: "iot/call · 'TRIGGER'",
    rule: 'Aktif saat Power OFF · 2x blink',
  },
  {
    key: 'fuel',
    label: '4. Fuel',
    topic: "iot/fuel · 'TRIGGER'",
    rule: 'Aktif saat Power OFF · 3s preview',
  },
  {
    key: 'power',
    label: '5. On / Off',
    topic: "iot/power · 'ON'/'OFF'",
    rule: 'Toggle relay · Self-check 0-120-0',
  },
  {
    key: 'starter',
    label: 'Slide Motor (Starter)',
    topic: "iot/starter · 'TRIGGER'",
    rule: 'Geser motor ke kanan saat Power ON',
  },
];

export const DartCodePanel: React.FC<DartCodePanelProps> = ({
  onSelectControlLine,
  lastMqttLog,
}) => {
  const [activeFile, setActiveFile] = useState<FileTabId>('main');
  const [copied, setCopied] = useState(false);

  const currentTab = useMemo(
    () => FILE_TABS.find((t) => t.id === activeFile) ?? FILE_TABS[0],
    [activeFile]
  );

  const lines = useMemo(
    () => currentTab.content.split('\n'),
    [currentTab.content]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentTab.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([currentTab.content], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentTab.downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Wiring Matrix for Repo Integration */}
      <section className="rounded-xl border border-zinc-800 bg-[#16181C] p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">
            Kabel Logic MQTT (cwmefby-max/mqtt)
          </h2>
          <span className="font-mono text-xs text-blue-400">
            {lastMqttLog ?? 'sf1d606c.ala.asia-southeast1.emqxsl.com:8084 (WSS) · siap diuji'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {WIRING_MAP.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectControlLine?.(item.key)}
              className="flex min-h-[44px] flex-col items-start justify-center rounded-lg border border-zinc-800 bg-[#1D2025] px-3 py-2.5 text-left transition-colors hover:border-zinc-600 hover:bg-[#23272D]"
            >
              <span className="text-xs font-semibold text-white">
                {item.label}
              </span>
              <span className="mt-0.5 font-mono text-[11px] text-blue-400">
                {item.topic}
              </span>
              <span className="mt-0.5 text-[11px] text-zinc-400">
                {item.rule}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Ready-to-Push Repo Info */}
      <section className="rounded-xl border border-zinc-800 bg-[#16181C] p-5">
        <h2 className="text-sm font-semibold text-white">
          Siap Push &amp; Build APK di cwmefby-max/aistudio
        </h2>
        <ol className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-zinc-300 tabular-nums">
          <li>
            1. Seluruh project Flutter (<span className="font-mono text-white">lib/</span>,{' '}
            <span className="font-mono text-white">android/</span>,{' '}
            <span className="font-mono text-white">ios/</span>,{' '}
            <span className="font-mono text-white">pubspec.yaml</span>,{' '}
            <span className="font-mono text-white">test/</span>, dan{' '}
            <span className="font-mono text-blue-400">.github/workflows/build-apk.yml</span>) sudah lengkap tersimpan di workspace ini.
          </li>
          <li>
            2. Klik tombol <span className="font-semibold text-white">Save / Push to GitHub</span> di AI Studio untuk mengirim seluruh file ini ke repo{' '}
            <span className="font-mono text-white">cwmefby-max/aistudio</span>.
          </li>
          <li>
            3. Setelah push selesai, buka tab <span className="font-semibold text-white">Actions</span> di{' '}
            <span className="font-mono text-white">cwmefby-max/aistudio</span> untuk langsung mengunduh file{' '}
            <span className="font-mono text-[#60A5FA]">app-release-apk</span>.
          </li>
        </ol>
      </section>

      {/* Multi-File Source Viewer */}
      <section className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#141619]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-[#1A1C20] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#111316] p-1">
            {FILE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFile(tab.id)}
                className={`min-h-[34px] rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeFile === tab.id
                    ? 'bg-[#282B30] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-zinc-700 bg-zinc-800/80 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
            >
              <Download className="h-3.5 w-3.5" />
              Download {currentTab.downloadName}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#60A5FA]" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Salin {currentTab.path}
                </>
              )}
            </button>
          </div>
        </div>

        <div className="max-h-[540px] overflow-auto p-4 font-mono text-[12px] leading-[1.6] text-zinc-200">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, index) => (
                <tr key={index} className="hover:bg-white/[0.03]">
                  <td className="w-10 select-none pr-4 text-right text-zinc-600 tabular-nums align-top">
                    {index + 1}
                  </td>
                  <td className="whitespace-pre text-zinc-200">{line || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
