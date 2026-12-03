import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import { TopBar } from './components/TopBar';
import { Segmented } from './components/Segmented';
import { LibraryScreen } from './screens/LibraryScreen';
import { FriendsScreen } from './screens/FriendsScreen';
import { QuickAddSheet } from './components/QuickAddSheet';
import { RecordFlowProvider, RecordFocus } from './components/RecordFlow';
import { SaveStatusBanner } from './components/SaveStatusBanner';
import { useAppStore, AppStoreProvider } from './store/AppStore';
import { BlessingGuideScreen } from './screens/BlessingGuideScreen';
import { BlessingsScreen } from './screens/BlessingsScreen';
import { ProgressScreen } from './screens/ProgressScreen';
import { TracksScreen } from './screens/TracksScreen';
import { CelebrationToast } from './components/gameplay';
import { GoalBurst } from './components/GoalBurst';
import { HolidaysScreen } from './screens/HolidaysScreen';
import { HomeScreen } from './screens/HomeScreen';
import { LashonHaraScreen } from './screens/LashonHaraScreen';
import { MitzvotScreen } from './screens/MitzvotScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { PrayersScreen } from './screens/PrayersScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { TorahScreen } from './screens/TorahScreen';
import { FeatureKey, TabKey, TogetherTarget } from './types';
import { useNativeShell } from './native/useNativeShell';
import { useReminders } from './native/useReminders';

// Loaded on demand: the learning schedules are the largest data in the bundle.
const LearningScreen = lazy(() => import('./screens/LearningScreen').then((m) => ({ default: m.LearningScreen })));
// "לומדים יחד": the real social challenge, only in builds with a backend and VITE_SOCIAL=true.
const TogetherScreen = SOCIAL_ENABLED ? lazy(() => import('./screens/TogetherScreen')) : null;
const LeaderboardScreen = SOCIAL_ENABLED ? lazy(() => import('./screens/LeaderboardScreen')) : null;
const TogetherAutoSync = SOCIAL_ENABLED ? lazy(() => import('./components/TogetherAutoSync')) : null;
const CheersCelebration = SOCIAL_ENABLED ? lazy(() => import('./components/CheersCelebration')) : null;
const TogetherHomeCard = SOCIAL_ENABLED ? lazy(() => import('./components/TogetherHomeCard')) : null;
// Prayer and Tehillim texts are large; they load only when opened.
const SiddurScreen = lazy(() => import('./screens/SiddurScreen').then((m) => ({ default: m.SiddurScreen })));
const TehillimScreen = lazy(() => import('./screens/TehillimScreen').then((m) => ({ default: m.TehillimScreen })));
import { SOCIAL_ENABLED } from './config/features';
import { BACKEND_ENABLED } from './backend/config';
import { onAuthReturn } from './backend/oauth';

function MitzvotApp() {
  const { hydrated, state, calendar, storageError, flush, refreshClock } = useAppStore();
  const [tab, setTab] = useState<TabKey>('today');
  const [feature, setFeature] = useState<FeatureKey>(null);
  // The shared add sheet; opened for one habit it is narrowed to its actions (round 13, U5).
  // Each opening gets its own key: the sheet starts fresh, already on the right step (round 14).
  const [quickAdd, setQuickAdd] = useState<{ focus: RecordFocus | null; n: number } | null>(null);
  const openings = useRef(0);
  const quickAddVisible = quickAdd !== null;
  const openQuickAdd = (focus: RecordFocus | null) => setQuickAdd({ focus, n: (openings.current += 1) });
  const setQuickAddVisible = (open: boolean) => (open ? openQuickAdd(null) : setQuickAdd(null));

  // A sign-in return (Google / Apple) – also on a cold start that opens on Home – brings up the
  // account section, which finishes the sign-in ("לומדים יחד", review §5ב.2).
  useEffect(() => {
    if (!BACKEND_ENABLED) return;
    return onAuthReturn(() => {
      setFeature(null);
      setTab('me');
    });
  }, []);

  // After "delete all data" the user goes through onboarding again and should land on the home tab.
  useEffect(() => {
    if (!state.onboarded) {
      setTab('today');
      setFeature(null);
    }
  }, [state.onboarded]);

  const selectTab = (next: TabKey) => {
    setFeature(null);
    setHistory([]);
    setTab(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  // Screens opened from inside another screen (e.g. the Siddur from "What blessing?") return to it.
  const [history, setHistory] = useState<Array<{ feature: FeatureKey; param?: string }>>([]);
  const [featureParam, setFeatureParam] = useState<string | undefined>(undefined);

  const openFeature = (next: FeatureKey, param?: string) => {
    setHistory(next === null ? [] : (h) => (feature ? [...h, { feature, param: featureParam }] : []));
    setFeature(next);
    setFeatureParam(param);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const goBack = () => {
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFeature(prev ? prev.feature : null);
    setFeatureParam(prev?.param);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  useNativeShell({
    onBack: () => {
      if (quickAddVisible) {
        setQuickAddVisible(false);
        return true;
      }
      if (feature) {
        goBack();
        return true;
      }
      if (tab !== 'today') {
        setTab('today');
        return true;
      }
      return false;
    },
    onDeepLink: (target) => {
      setQuickAddVisible(false);
      setTab(target.tab);
      setHistory([]);
      setFeature(target.feature);
    },
    onBackground: () => void flush(),
    onForeground: refreshClock,
  });

  // A tap on the daily reminder opens the home screen; it records nothing.
  useReminders(() => {
    setQuickAddVisible(false);
    selectTab('today');
  });

  const openProfile = () => selectTab('me');
  const back = goBack;

  const content = (() => {
    const common = { onBack: back, onOpenProfile: openProfile };
    const lazyFallback = <p dir="rtl" className="p-6 text-center text-ink-muted">טוען…</p>;
    const openSiddur = (id?: string) => openFeature('siddur', id);
    const openTehillim = () => openFeature('tehillim');
    switch (feature) {
      case 'blessings':
        return <BlessingsScreen {...common} />;
      case 'torah':
        return <TorahScreen {...common} />;
      case 'speech':
        return <LashonHaraScreen {...common} />;
      case 'prayers':
        return <PrayersScreen {...common} onOpenSiddur={openSiddur} />;
      case 'blessingGuide':
        return <BlessingGuideScreen {...common} onOpenSiddur={openSiddur} />;
      case 'learning':
        return (
          <Suspense fallback={<p dir="rtl" className="p-6 text-center text-ink-muted">טוען…</p>}>
            <LearningScreen {...common} onOpenTehillim={openTehillim} />
          </Suspense>
        );
      case 'siddur':
        return (
          <Suspense fallback={lazyFallback}>
            <SiddurScreen {...common} initialId={featureParam} />
          </Suspense>
        );
      case 'tehillim':
        return (
          <Suspense fallback={lazyFallback}>
            <TehillimScreen {...common} initial={featureParam} />
          </Suspense>
        );
      case 'mitzvot':
        return <MitzvotScreen {...common} />;
      case 'together':
        if (!TogetherScreen) break;
        return (
          <Suspense fallback={lazyFallback}>
            <TogetherScreen {...common} target={togetherTargetOf(featureParam)} onOpenLearning={() => openFeature('learning')} onOpenTehillim={() => openFeature('tehillim')} />
          </Suspense>
        );
      case 'holidays':
        return <HolidaysScreen {...common} />;
      case 'goals':
        // Older entry point (deep links, inner screens): the progress tab.
        return <ProgressScreen />;
      default:
        break;
    }

    const top = <TopBar onOpenProfile={openProfile} onOpenProgress={() => selectTab('progress')} />;
    switch (tab) {
      case 'progress':
      case 'tracks':
        // "ההתקדמות שלי" holds the progress and the challenges (as in the design).
        return (
          <div className="flex-1 bg-canvas flex flex-col">
            <div className="px-4 pt-2">{top}</div>
            <div className="px-4">
              <Segmented
                label="ההתקדמות שלי"
                value={tab === 'tracks' ? 'tracks' : 'progress'}
                options={[
                  { value: 'progress', label: 'התקדמות' },
                  { value: 'tracks', label: 'אתגרים' },
                ]}
                onChange={(v) => setTab(v as TabKey)}
              />
            </div>
            {tab === 'tracks' ? <TracksScreen onOpenFeature={openFeature} /> : <ProgressScreen />}
          </div>
        );
      case 'library':
        return <LibraryScreen onOpenFeature={openFeature} onOpenProfile={openProfile} onOpenProgress={() => selectTab('progress')} />;
      case 'calendar':
        return <HolidaysScreen onBack={() => selectTab('today')} onOpenProfile={openProfile} />;
      case 'friends':
      case 'community':
        return (
          <FriendsScreen
            top={top}
            leaderboard={
              LeaderboardScreen ? (
                <Suspense fallback={lazyFallback}>
                  <LeaderboardScreen onOpenProfile={openProfile} onOpenTogether={() => openFeature('together')} />
                </Suspense>
              ) : null
            }
            together={
              TogetherScreen ? (
                <Suspense fallback={lazyFallback}>
                  <TogetherScreen onBack={() => selectTab('today')} onOpenProfile={openProfile} onOpenLearning={() => openFeature('learning')} onOpenTehillim={() => openFeature('tehillim')} />
                </Suspense>
              ) : null
            }
          />
        );
      case 'me':
        return <ProfileScreen onBack={() => selectTab('today')} />;
      case 'today':
      default:
        return (
          <HomeScreen
            onOpenFeature={openFeature}
            onOpenProfile={openProfile}
            onOpenProgress={() => selectTab('progress')}
            onOpenTracks={() => selectTab('tracks')}
            onQuickAdd={() => setQuickAddVisible(true)}
            socialCard={
              TogetherHomeCard ? (
                <Suspense fallback={null}>
                  <TogetherHomeCard
                    onOpen={(t) => openFeature('together', JSON.stringify(t))}
                  />
                </Suspense>
              ) : null
            }
          />
        );
    }
  })();

  if (!hydrated) {
    return (
      <div className="min-h-dvh max-w-[460px] mx-auto flex flex-col items-center justify-center bg-canvas">
        <div dir="rtl" className="text-ink text-[34px] font-black">
          מצוות<span className="text-brand">+</span>
        </div>
        <p dir="rtl" className="text-ink-muted text-[14px] mt-2">
          מכינים את היום שלך...
        </p>
      </div>
    );
  }

  if (storageError) {
    return (
      <div dir="rtl" role="alert" className="min-h-dvh max-w-[460px] mx-auto flex flex-col items-center justify-center bg-canvas px-6 text-center">
        <p className="text-ink text-[20px] font-black">לא הצלחנו לקרוא את הנתונים שבמכשיר</p>
        <p className="text-ink-muted text-[14px] mt-2">הנתונים לא נמחקו. סגרו את האפליקציה ופתחו אותה שוב.</p>
      </div>
    );
  }

  if (!state.onboarded) {
    return <OnboardingScreen />;
  }

  return (
    <div className="min-h-dvh max-w-[460px] mx-auto flex flex-col bg-canvas sm:border-x sm:border-line sm:shadow-xl">
      <SaveStatusBanner />
      <RecordFlowProvider openQuickAdd={(focus) => openQuickAdd(focus ?? null)}>
        <main className="flex-1 flex flex-col">{content}</main>
      </RecordFlowProvider>
      <BottomNav active={tab} onSelect={selectTab} />
      <QuickAddSheet key={quickAdd?.n ?? 0} visible={quickAddVisible} focus={quickAdd?.focus ?? null} onClose={() => setQuickAddVisible(false)} />
      <GoalBurst />
      <CelebrationToast onNext={(f) => (f ? openFeature(f, f === 'tehillim' ? 'today' : undefined) : selectTab('today'))} />
      {TogetherAutoSync ? (
        <Suspense fallback={null}>
          <TogetherAutoSync />
        </Suspense>
      ) : null}
      {CheersCelebration ? (
        <Suspense fallback={null}>
          <CheersCelebration />
        </Suspense>
      ) : null}
    </div>
  );
}

export default function App() {
  return (
    <AppStoreProvider>
      <MitzvotApp />
    </AppStoreProvider>
  );
}

/** The item "לומדים יחד" opens with (from the home card); anything else opens its main screen. */
function togetherTargetOf(param: string | undefined): TogetherTarget {
  try {
    const t = param ? (JSON.parse(param) as TogetherTarget) : null;
    return t && (t.kind === 'challenge' || t.kind === 'invitation' || t.kind === 'hub') ? t : { kind: 'hub' };
  } catch {
    return { kind: 'hub' };
  }
}
