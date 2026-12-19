import { useEffect, useState } from 'react';
import { OPEN_GRANT_EVENT, peekPendingGrantOpen } from '@/lib/grants';
import { RoomSopsButton } from '@/components/documents/RoomSops';
import { RoomFormsButton } from '@/components/documents/SignwellForms';
import { RoomTour, useRoomTour, type TourStep } from '@/components/RoomTour';
import { InventoryRoom } from '@/components/inventory/InventoryRoom';
import { DeptCalendar } from '@/components/calendar/DeptCalendar';
import { GrantsRoom } from './GrantsRoom';
import { OnboardingEditor } from '@/components/admin/OnboardingEditor';
import { DocumentsEditor } from '@/components/admin/DocumentsEditor';
import { SignwellFormsEditor } from '@/components/admin/SignwellFormsEditor';

// Every tab here is for anyone with Operations room access.
// (The Staff tab was removed 2026-12-14: staff records are kept in Google Drive only.)
type OpsTab = 'calendar' | 'grants' | 'inventory' | 'onboarding' | 'documents' | 'signwell';

const OPS_TABS: { value: OpsTab; label: string }[] = [
  { value: 'calendar', label: 'Calendar' },
  { value: 'grants', label: 'Grants' },
  { value: 'inventory', label: 'Inventory' },
  { value: 'onboarding', label: 'Onboarding Checklist' },
  { value: 'documents', label: 'Documents' },
  { value: 'signwell', label: 'SignWell Forms' },
];

const OPS_TOUR_STEPS: TourStep[] = [
  {
    icon: '⚙️',
    title: 'Operations',
    body: "This room handles the internal side of Sparrow: tracking inventory, grant obligations, and the setup that other rooms rely on. It runs quietly in the background so everything else can run well.",
    tag: null,
  },
  {
    icon: '📦',
    title: 'Inventory tab',
    body: "Track all supplies and assets across Sparrow locations. Log what comes in and goes out. The Benton County filing batches — monthly consumables, December reporting, house flips — are managed here too.",
    tag: { icon: '📦', label: 'Inventory' },
  },
  {
    icon: '📜',
    title: 'Grants tab',
    body: "Track every active grant — funder details, the annual certification deadline, and every funder notification actually sent (insurance, management, ownership, or debt changes). Grants marked \"prior consent required\" are flagged so nobody acts without sign-off first.",
    tag: { icon: '📜', label: 'Grants' },
  },
  {
    icon: '🗂️',
    title: 'Setup tabs',
    body: "Onboarding Checklist sets the steps new staff see. Documents manages the Resource Library. SignWell Forms manages the form links staff see in each room and in Documents.",
    tag: null,
  },
  {
    icon: '✨',
    title: "You're all set",
    body: "Inventory is your source of truth for supplies and county filing. Grants keeps the long-term compliance obligations from slipping.",
    tag: null,
  },
];

export function OperationsRoom() {
  const { tourOpen, dismissTour } = useRoomTour('sparrow_ops_toured_v1');
  // Arriving from "Open in Grants room" on the calendar starts on the Grants tab; the event
  // covers already being in Operations (its Calendar tab).
  const [opsTab, setOpsTab] = useState<OpsTab>(() => (peekPendingGrantOpen() ? 'grants' : 'calendar'));
  useEffect(() => {
    const open = () => setOpsTab('grants');
    window.addEventListener(OPEN_GRANT_EVENT, open);
    return () => window.removeEventListener(OPEN_GRANT_EVENT, open);
  }, []);

  return (
    <div className={`mx-auto px-4 py-8 sm:px-6 ${opsTab === 'inventory' || opsTab === 'grants' ? 'max-w-[1800px]' : 'max-w-4xl'}`}>
      <RoomTour steps={OPS_TOUR_STEPS} open={tourOpen} onDismiss={dismissTour} />
      <div className="flex items-start justify-between gap-4">
        <h1 className="font-serif text-2xl font-semibold">Operations</h1>
        <div className="flex items-center gap-2">
          <RoomSopsButton room="operations" />
          <RoomFormsButton room="operations" />
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-6 inline-flex flex-wrap rounded-xl border border-sparrow-rule dark:border-sparrow-dark-border bg-white dark:bg-sparrow-dark-surface p-1 text-sm">
        {OPS_TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => setOpsTab(t.value)}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              opsTab === t.value ? 'bg-sparrow-green text-white' : 'text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {opsTab === 'inventory' ? (
          <InventoryRoom />
        ) : opsTab === 'calendar' ? (
          <DeptCalendar department="ops" />
        ) : opsTab === 'grants' ? (
          <GrantsRoom />
        ) : opsTab === 'onboarding' ? (
          <OnboardingEditor />
        ) : opsTab === 'documents' ? (
          <DocumentsEditor />
        ) : (
          <SignwellFormsEditor />
        )}
      </div>
    </div>
  );
}
