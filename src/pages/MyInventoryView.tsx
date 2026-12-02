import { StaffSubmissionView } from '@/components/inventory/StaffSubmissionView';

// No "this month" badge in the header: each location card shows the month
// of its own open sheet, which can be last month's until that's submitted.
export function MyInventoryView() {
  return (
    <div className="flex flex-col h-full">
      <div className="border-b border-sparrow-rule dark:border-sparrow-dark-border px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-serif text-2xl font-semibold">My Inventory</h1>
            <p className="text-sm text-sparrow-gray dark:text-sparrow-dark-gray mt-0.5">
              Log additions and removals for your area each month
            </p>
          </div>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <StaffSubmissionView />
      </div>
    </div>
  );
}
