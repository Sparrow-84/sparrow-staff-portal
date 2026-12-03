import { useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { StaffSubmissionView } from './StaffSubmissionView';
import { OpsSubmissionsView } from './OpsSubmissionsView';
import { FilingView } from './FilingView';
import { ConsumablesForm } from './ConsumablesForm';
import { HouseFlipWorkflow } from './HouseFlipWorkflow';
import { AssetRegisterView } from './AssetRegisterView';
import { HouseFlipsOpsView } from './HouseFlipsOpsView';

type OpsTab = 'submissions' | 'flips' | 'filing' | 'consumables' | 'register';

export function InventoryRoom() {
  const { profile } = useAuth();
  const isOps = profile?.ops_access ?? false;

  const [opsTab,     setOpsTab]     = useState<OpsTab>('submissions');
  const [openFlipId, setOpenFlipId] = useState<{ locationId: string; locationName: string } | null>(null);

  const tabBase   = 'px-4 py-2 text-sm font-medium border-b-2 transition';
  const tabActive = 'border-sparrow-green dark:border-sparrow-dark-green text-sparrow-green dark:text-sparrow-dark-green';
  const tabIdle   = 'border-transparent text-sparrow-gray dark:text-sparrow-dark-gray hover:text-sparrow-ink dark:hover:text-sparrow-dark-ink';

  return (
    <div className="flex flex-col h-full">
      {/* Room header */}
      <div className="border-b border-sparrow-rule dark:border-sparrow-dark-border px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-serif text-2xl font-semibold">Property Inventory</h1>
            <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
              {isOps
                ? 'Review and approve monthly submissions · Manage the asset register'
                : 'Log additions and removals for your area each month'}
            </p>
          </div>
        </div>

        {isOps && !openFlipId && (
          <div className="flex gap-1 mt-4 -mb-[1px] overflow-x-auto">
            <button
              onClick={() => setOpsTab('submissions')}
              className={`${tabBase} whitespace-nowrap ${opsTab === 'submissions' ? tabActive : tabIdle}`}
            >
              Submissions
            </button>
            <button
              onClick={() => setOpsTab('flips')}
              className={`${tabBase} whitespace-nowrap ${opsTab === 'flips' ? tabActive : tabIdle}`}
            >
              House Flips
            </button>
            <button
              onClick={() => setOpsTab('filing')}
              className={`${tabBase} whitespace-nowrap ${opsTab === 'filing' ? tabActive : tabIdle}`}
            >
              Benton County Filing
            </button>
            <button
              onClick={() => setOpsTab('consumables')}
              className={`${tabBase} whitespace-nowrap ${opsTab === 'consumables' ? tabActive : tabIdle}`}
            >
              Consumables
            </button>
            <button
              onClick={() => setOpsTab('register')}
              className={`${tabBase} whitespace-nowrap ${opsTab === 'register' ? tabActive : tabIdle}`}
            >
              Asset Register
            </button>
          </div>
        )}
      </div>

      {/* Room content */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {isOps ? (
          openFlipId ? (
            <HouseFlipWorkflow
              locationId={openFlipId.locationId}
              locationName={openFlipId.locationName}
              onBack={() => setOpenFlipId(null)}
            />
          ) : opsTab === 'submissions' ? (
            <OpsSubmissionsView />
          ) : opsTab === 'flips' ? (
            <HouseFlipsOpsView
              onOpenFlip={(locationId, locationName) => setOpenFlipId({ locationId, locationName })}
            />
          ) : opsTab === 'filing' ? (
            <FilingView />
          ) : opsTab === 'consumables' ? (
            <ConsumablesForm />
          ) : (
            <AssetRegisterView />
          )
        ) : (
          <StaffSubmissionView />
        )}
      </div>
    </div>
  );
}
