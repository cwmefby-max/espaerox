/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import dartSource from '../lib/main.dart?raw';
import { VehiclePhonePreview, UnitControlKey } from './components/VehiclePhonePreview';
import { DartCodePanel } from './components/DartCodePanel';

export default function App() {
  const [mobileTab, setMobileTab] = useState<'preview' | 'code'>('preview');
  const [highlightedControl, setHighlightedControl] = useState<UnitControlKey | null>(null);
  const [lastMqttLog, setLastMqttLog] = useState<string | null>(null);
  const [headerCopied, setHeaderCopied] = useState(false);

  const handleCopyFromHeader = async () => {
    try {
      await navigator.clipboard.writeText(dartSource);
      setHeaderCopied(true);
      window.setTimeout(() => setHeaderCopied(false), 2000);
    } catch {
      setHeaderCopied(false);
    }
  };

  const handleControlTriggered = (key: UnitControlKey, mqttLog?: string) => {
    setHighlightedControl(key);
    if (mqttLog) {
      setLastMqttLog(mqttLog);
    }
    window.setTimeout(() => {
      setHighlightedControl((prev) => (prev === key ? null : prev));
    }, 1200);
  };

  return (
    <div className="min-h-screen bg-[#0F1114] text-zinc-100">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-zinc-800/80 bg-[#0F1114]/95">
        <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-8 px-6 py-4">
          <span className="whitespace-nowrap shrink-0 text-base font-bold tracking-tight text-white">
            Mefby SmartLock · MQTT UI
          </span>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <a
              href="#preview"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-white"
            >
              Mobile Preview
            </a>
            <a
              href="#dart-code"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-white"
            >
              Integrated Code &amp; APK
            </a>
          </nav>

          <button
            type="button"
            onClick={handleCopyFromHeader}
            className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
          >
            {headerCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#60A5FA]" />
                Copied main.dart
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy main.dart
              </>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Tab Switcher */}
      <div className="mx-auto max-w-[1380px] px-4 pt-4 lg:hidden">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#1A1C20] p-1">
          <button
            type="button"
            onClick={() => setMobileTab('preview')}
            className={`min-h-[44px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
              mobileTab === 'preview'
                ? 'bg-[#2B2E33] text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Interactive Preview
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('code')}
            className={`min-h-[44px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
              mobileTab === 'code'
                ? 'bg-[#2B2E33] text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Dart &amp; Build APK
          </button>
        </div>
      </div>

      {/* Main 2-Column Studio Workspace */}
      <main className="mx-auto grid max-w-[1380px] grid-cols-1 items-start gap-8 px-4 py-6 sm:px-6 lg:grid-cols-[410px_minmax(0,1fr)] lg:py-8">
        <section
          id="preview"
          className={`${mobileTab === 'preview' ? 'block' : 'hidden'} lg:block`}
        >
          <VehiclePhonePreview
            activeHighlight={highlightedControl}
            onControlTriggered={handleControlTriggered}
          />
        </section>

        <section
          id="dart-code"
          className={`${mobileTab === 'code' ? 'block' : 'hidden'} lg:block min-w-0`}
        >
          <div className="mb-5">
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Native Flutter UI Preview (lib/main.dart)
            </h1>
            <p className="mt-1.5 text-sm text-zinc-400">
              Preview interaktif ini disinkronkan langsung dengan widget native Flutter pada{' '}
              <span className="font-mono text-zinc-200">lib/main.dart</span> dan{' '}
              <span className="font-mono text-zinc-200">lib/mqtt_setup_page.dart</span>{' '}
              (Bebas Neue hero, Fuel Level, tombol Lock/Seat/Call/Fuel/Power, swipe-to-start, peta Mapbox Standard 3D, telemetri, dan Broker Setup).
            </p>
          </div>

          <DartCodePanel
            onSelectControlLine={(key) => handleControlTriggered(key)}
            lastMqttLog={lastMqttLog}
          />
        </section>
      </main>
    </div>
  );
}
