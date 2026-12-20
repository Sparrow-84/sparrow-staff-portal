import { useEffect, useState } from 'react';
import { OPEN_CHAT_EVENT } from '@/lib/external-chat';
import { OPEN_GRANT_EVENT } from '@/lib/grants';
import { OPEN_NOTES_EVENT, takePendingNotesRequest, type OpenNotesRequest } from '@/lib/noteTasks';
import { supabase } from '@/lib/supabase';
import type { CalendarEvent } from '@/lib/calendar';
import { MeetingNotesView } from './calendar/MeetingNotesView';
import { useAuth } from '@/auth/AuthContext';
import { ChatProvider } from '@/chat/ChatContext';
import { NotificationsProvider } from '@/chat/NotificationsContext';
import { TabBadge } from './TabBadge';
import { fetchMyOnboardingChecklist } from '@/lib/ops';
import { Header } from './Header';
import { Sidebar, hasResidentServicesAccess, type View } from './Sidebar';
import { WidgetHome } from './home/WidgetHome';
import { TasksView } from '@/pages/TasksView';
import { CalendarView } from '@/pages/CalendarView';
import { NotesView } from '@/pages/NotesView';
import { ChatPanel } from './chat/ChatPanel';
import { SettingsView } from '@/pages/SettingsView';
import { TwinOaksRoom } from './twinoaks/TwinOaksRoom';
import { LcpRoom } from './lcp/LcpRoom';
import { PartnershipsRoom } from './partnerships/PartnershipsRoom';
import { ResidentServicesRoom } from './resident-services/ResidentServicesRoom';
import { OperationsRoom } from './ops/OperationsRoom';
import { StaffAdmin } from './admin/StaffAdmin';
import { OnboardingView } from './onboarding/OnboardingView';
import { DocumentsRoom } from './documents/DocumentsRoom';
import { OPEN_FORMS_LIBRARY_EVENT } from './documents/SignwellForms';
import { TeamView } from '@/pages/TeamView';
import { ValuesFooter } from './ValuesFooter';
import { StoriesRoom } from './stories/StoriesRoom';
import { MyInventoryView } from '@/pages/MyInventoryView';

export function AppShell() {
  const { profile } = useAuth();
  const [view, setView] = useState<View>('home');
  const [navOpen, setNavOpen] = useState(false);
  const [chatPanelOpen, setChatPanelOpen] = useState(false);
  const [hasOnboarding, setHasOnboarding] = useState(false);
  // Bumped by a room's Forms panel ("See every Sparrow form") to open Documents on its forms tab.
  const [formsLibraryOpenCount, setFormsLibraryOpenCount] = useState(0);

  useEffect(() => {
    const open = () => { setFormsLibraryOpenCount((n) => n + 1); setView('documents'); };
    window.addEventListener(OPEN_FORMS_LIBRARY_EVENT, open);
    return () => window.removeEventListener(OPEN_FORMS_LIBRARY_EVENT, open);
  }, []);

  // "Open in Grants room" on a grant date in the calendar jumps to Operations (which then
  // opens its Grants tab and the record — see openInGrantsRoom in lib/grants.ts).
  useEffect(() => {
    const open = () => setView('operations');
    window.addEventListener(OPEN_GRANT_EVENT, open);
    return () => window.removeEventListener(OPEN_GRANT_EVENT, open);
  }, []);

  // A task's "Open notes": meeting notes open right here on top of whatever screen
  // you're on; a Notepad note switches to the Notes page (which opens it).
  const [openMeeting, setOpenMeeting] = useState<{ event: CalendarEvent; key: string | null } | null>(null);
  useEffect(() => {
    async function onOpen(e: Event) {
      const req = (e as CustomEvent<OpenNotesRequest>).detail;
      if (!req) return;
      if (req.kind === 'notepad') {
        setView('notes');
        return;
      }
      takePendingNotesRequest('meeting');
      const { data } = await supabase.from('calendar_events').select('*').eq('id', req.id).maybeSingle();
      if (data) setOpenMeeting({ event: data as CalendarEvent, key: req.key ?? null });
    }
    window.addEventListener(OPEN_NOTES_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_NOTES_EVENT, onOpen);
  }, []);

  // "Message" buttons elsewhere (e.g. a volunteer's record) open the Messages panel on that chat.
  useEffect(() => {
    const open = () => setChatPanelOpen(true);
    window.addEventListener(OPEN_CHAT_EVENT, open);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, open);
  }, []);

  useEffect(() => {
    fetchMyOnboardingChecklist()
      .then((cl) => { if (cl) setHasOnboarding(true); })
      .catch(() => {});
  }, []);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const tocAccess = isAdmin || profile.toc_access;
  const lcpAccess = isAdmin || profile.lcp_role === 'full' || profile.lcp_role === 'extended';
  const partnershipsAccess = isAdmin || profile.partnerships_access;
  const opsAccess = isAdmin || profile.ops_access;
  const storiesAccess = isAdmin || profile.stories_access;

  function handleOnboardingDone() {
    setHasOnboarding(false);
    setView('home');
  }

  function handleNavigate(v: View) {
    if (v === 'messages') {
      setChatPanelOpen((prev) => !prev);
      return;
    }
    if (v === 'documents') setFormsLibraryOpenCount(0); // the sidebar opens Documents on its first tab
    setView(v);
  }

  return (
    <ChatProvider>
      <NotificationsProvider>
      <TabBadge />
      <div className="flex min-h-screen flex-col">
        <Header profile={profile} onMenu={() => setNavOpen(true)} onNavigate={handleNavigate} />
        <div className="flex flex-1 overflow-x-hidden">
          <Sidebar
            view={view}
            isAdmin={isAdmin}
            tocAccess={tocAccess}
            lcpAccess={lcpAccess}
            partnershipsAccess={partnershipsAccess}
            opsAccess={opsAccess}
            storiesAccess={storiesAccess}
            hasOnboarding={hasOnboarding}
            onNavigate={handleNavigate}
            open={navOpen}
            onClose={() => setNavOpen(false)}
          />
          {/* min-w-0 is the actual fix here — a flex item's default min-width
              is "auto", meaning it refuses to shrink below its content's
              natural width. Without this, wide content anywhere inside (like
              the Inventory table) forces <main> — and with it the whole page,
              sidebar included — wider than the viewport, so the browser
              scrolls the entire app sideways instead of just the content
              that's actually wide. */}
          <main className="flex-1 min-w-0">
            {view === 'onboarding' && <OnboardingView onDone={handleOnboardingDone} />}
            {view === 'home' && <WidgetHome onNavigate={handleNavigate} />}
            {view === 'tasks' && <TasksView />}
            {view === 'calendar' && <CalendarView />}
            {view === 'notes' && <NotesView />}
            {view === 'settings' && <SettingsView />}
            {view === 'twin-oaks' && <TwinOaksRoom />}
            {view === 'lcp' && <LcpRoom />}
            {view === 'partnerships' && <PartnershipsRoom />}
            {view === 'resident-services' && hasResidentServicesAccess(profile, isAdmin, partnershipsAccess) && <ResidentServicesRoom />}
            {view === 'operations' && <OperationsRoom />}
            {view === 'documents' && (
              <DocumentsRoom key={formsLibraryOpenCount} initialTab={formsLibraryOpenCount > 0 ? 'forms' : 'documents'} />
            )}
            {view === 'team' && <TeamView />}
            {view === 'staff' && <StaffAdmin />}
            {view === 'stories' && <StoriesRoom />}
            {view === 'inventory' && <MyInventoryView />}
          </main>
        </div>
        <ValuesFooter />
        <ChatPanel open={chatPanelOpen} onClose={() => setChatPanelOpen(false)} />
        {openMeeting && profile && (
          <MeetingNotesView
            event={openMeeting.event}
            userId={profile.id}
            highlightKey={openMeeting.key}
            onClose={() => setOpenMeeting(null)}
          />
        )}
      </div>
      </NotificationsProvider>
    </ChatProvider>
  );
}
