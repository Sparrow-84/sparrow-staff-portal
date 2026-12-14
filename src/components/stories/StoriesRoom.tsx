import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { RoomSopsButton } from '@/components/documents/RoomSops';
import { RoomFormsButton } from '@/components/documents/SignwellForms';
import { fetchProfiles } from '@/lib/data';
import {
  getLayer2Consents,
  getMediaEvents,
  getStories,
  getStoryParticipants,
  getStoryTags,
  type Story,
  type StoryLayer2Consent,
  type StoryMediaEvent,
  type StoryParticipant,
  type StoryTag,
} from '@/lib/stories';
import { getStats, getStatLabels, type Stat, type StatLabel } from '@/lib/stats';
import type { Profile } from '@/lib/types';
import { StoriesTab } from './StoriesTab';
import { MediaReleaseTab } from './MediaReleaseTab';
import { PermissionsTab } from './PermissionsTab';
import { StoryPanel } from './StoryPanel';
import { StatsTab } from './StatsTab';
import { StatPanel } from './StatPanel';

type Tab = 'stories' | 'media' | 'permissions' | 'stats';

const TABS: { key: Tab; label: string }[] = [
  { key: 'stories', label: 'Stories' },
  { key: 'media', label: 'Photo & Media Release' },
  { key: 'permissions', label: 'Permissions' },
  { key: 'stats', label: 'Stats' },
];

export function StoriesRoom() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState<Tab>('stories');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [stories, setStories] = useState<Story[]>([]);
  const [events, setEvents] = useState<StoryMediaEvent[]>([]);
  const [consents, setConsents] = useState<StoryLayer2Consent[]>([]);
  const [participants, setParticipants] = useState<StoryParticipant[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [storyTags, setStoryTags] = useState<StoryTag[]>([]);
  const [stats, setStats] = useState<Stat[]>([]);
  const [statLabels, setStatLabels] = useState<StatLabel[]>([]);

  const [panelOpen, setPanelOpen] = useState(false);
  const [selectedStory, setSelectedStory] = useState<Story | null>(null);
  const [statPanelOpen, setStatPanelOpen] = useState(false);
  const [selectedStat, setSelectedStat] = useState<Stat | null>(null);

  const load = useCallback(async () => {
    try {
      const [ss, ev, co, pt, pp, tg, st, sl] = await Promise.all([
        getStories(),
        getMediaEvents(),
        getLayer2Consents(),
        getStoryParticipants(),
        fetchProfiles(),
        getStoryTags(),
        getStats(),
        getStatLabels(),
      ]);
      setStories(ss);
      setEvents(ev);
      setConsents(co);
      setParticipants(pt);
      setProfiles(pp);
      setStoryTags(tg);
      setStats(st);
      setStatLabels(sl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Stories & Media room.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openAdd() {
    setSelectedStory(null);
    setPanelOpen(true);
  }

  function openEdit(story: Story) {
    setSelectedStory(story);
    setPanelOpen(true);
  }

  function closePanel() {
    setPanelOpen(false);
  }

  function openAddStat() {
    setSelectedStat(null);
    setStatPanelOpen(true);
  }

  function openEditStat(stat: Stat) {
    setSelectedStat(stat);
    setStatPanelOpen(true);
  }

  function closeStatPanel() {
    setStatPanelOpen(false);
  }

  if (loading) return <p className="p-8 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">Loading Stories &amp; Media…</p>;
  if (error) return <p className="p-8 text-sm text-priority-p1">{error}</p>;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      {/* Room header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-semibold">Stories &amp; Media</h1>
          <p className="mt-1 text-sm text-sparrow-gray dark:text-sparrow-dark-gray">
            {stories.length} {stories.length === 1 ? 'story' : 'stories'} ·{' '}
            {events.length} {events.length === 1 ? 'event' : 'events'} logged ·{' '}
            {consents.length} photo {consents.length === 1 ? 'form' : 'forms'} on file ·{' '}
            {stats.length} {stats.length === 1 ? 'stat' : 'stats'}
          </p>
        </div>
        <RoomSopsButton room="stories" />
        <RoomFormsButton room="stories" />
      </div>

      {/* Tab bar */}
      <div className="mt-6 flex border-b border-sparrow-rule dark:border-sparrow-dark-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`px-4 py-2 text-sm font-medium transition ${
              activeTab === t.key
                ? '-mb-px border-b-2 border-sparrow-green dark:border-sparrow-dark-green text-sparrow-green dark:text-sparrow-dark-green'
                : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="mt-6">
        {activeTab === 'stories' && (
          <StoriesTab
            stories={stories}
            profiles={profiles}
            storyTags={storyTags}
            consents={consents}
            currentUserId={profile?.id ?? ''}
            onAdd={openAdd}
            onEdit={openEdit}
          />
        )}
        {activeTab === 'media' && (
          <MediaReleaseTab
            events={events}
            consents={consents}
            participants={participants}
            currentUserId={profile?.id ?? ''}
            onChanged={load}
          />
        )}
        {activeTab === 'permissions' && (
          <PermissionsTab participants={participants} consents={consents} />
        )}
        {activeTab === 'stats' && (
          <StatsTab
            stats={stats}
            statLabels={statLabels}
            onAdd={openAddStat}
            onEdit={openEditStat}
          />
        )}
      </div>

      {/* Story slide-over panel */}
      <StoryPanel
        open={panelOpen}
        story={selectedStory}
        profiles={profiles}
        storyTags={storyTags}
        participants={participants}
        consents={consents}
        currentUserId={profile?.id ?? ''}
        onClose={closePanel}
        onChanged={load}
        onTagsChanged={load}
      />

      {/* Stat slide-over panel */}
      <StatPanel
        open={statPanelOpen}
        stat={selectedStat}
        profiles={profiles}
        statLabels={statLabels}
        currentUserId={profile?.id ?? ''}
        onClose={closeStatPanel}
        onChanged={load}
        onLabelsChanged={load}
      />
    </div>
  );
}
