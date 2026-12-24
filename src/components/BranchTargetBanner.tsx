import { AlertTriangle, Building2, CheckCircle2 } from 'lucide-react';
import {
  ALL_BRANCHES_ID,
  ALL_BRANCHES_WRITE_ERROR_MESSAGE,
  INVALID_BRANCH_ERROR_MESSAGE,
  isConcreteBranchId,
} from '../lib/branches';

export interface ActiveBranchOption {
  id: string;
  name: string;
  active?: boolean;
}

export interface BranchWriteContext {
  /** Currently selected branch ID from the header switcher (may be 'all'). */
  selectedBranchId: string;
  /** Display name for the currently selected branch. */
  selectedBranchName: string;
  /** True when the workspace has more than one active/configured branch. */
  hasMultipleBranches: boolean;
  /** Active branches that are valid targets for write operations. */
  activeBranches: ActiveBranchOption[];
  /** True when logged in as a linked single-branch device account. */
  isBranchAccount: boolean;
}

interface BranchTargetBannerProps {
  branchContext?: BranchWriteContext;
  /** Branch ID locked when the form/modal was opened or draft started. */
  lockedBranchId: string;
  /** Called when the user explicitly confirms switching the open form to the newly selected branch. */
  onConfirmSwitchBranch?: (nextBranchId: string) => void;
  /** Called when the user explicitly confirms keeping the form on its original branch. */
  onKeepOriginalBranch?: () => void;
  /** Optional compact styling for dense POS/modal bars. */
  compact?: boolean;
}

/**
 * Resolves the effective branch display name and validation state for a locked form target.
 */
export function evaluateLockedBranch(
  branchContext: BranchWriteContext | undefined,
  lockedBranchId: string,
): {
  valid: boolean;
  changed: boolean;
  targetBranchId: string;
  targetBranchName: string;
  currentBranchId: string;
  currentBranchName: string;
  errorMessage: string;
} {
  if (!branchContext) {
    return {
      valid: isConcreteBranchId(lockedBranchId),
      changed: false,
      targetBranchId: lockedBranchId,
      targetBranchName: '',
      currentBranchId: lockedBranchId,
      currentBranchName: '',
      errorMessage: isConcreteBranchId(lockedBranchId) ? '' : INVALID_BRANCH_ERROR_MESSAGE,
    };
  }

  const currentBranchId = branchContext.selectedBranchId;
  const currentBranchName = branchContext.selectedBranchName;
  const targetMatch = branchContext.activeBranches.find((b) => b.id === lockedBranchId);
  const targetIsAll = lockedBranchId === ALL_BRANCHES_ID;
  const targetValid =
    isConcreteBranchId(lockedBranchId) &&
    (branchContext.activeBranches.length === 0 || Boolean(targetMatch && targetMatch.active !== false));
  const changed =
    !branchContext.isBranchAccount &&
    currentBranchId !== lockedBranchId &&
    (branchContext.hasMultipleBranches || targetIsAll || currentBranchId === ALL_BRANCHES_ID);

  let errorMessage = '';
  if (targetIsAll) {
    errorMessage = ALL_BRANCHES_WRITE_ERROR_MESSAGE;
  } else if (!targetValid) {
    errorMessage = INVALID_BRANCH_ERROR_MESSAGE;
  }

  return {
    valid: targetValid,
    changed,
    targetBranchId: lockedBranchId,
    targetBranchName: targetMatch?.name || (targetIsAll ? 'كل الفروع' : lockedBranchId || 'غير محدد'),
    currentBranchId,
    currentBranchName: currentBranchName || (currentBranchId === ALL_BRANCHES_ID ? 'كل الفروع' : currentBranchId),
    errorMessage,
  };
}

export function BranchTargetBanner({
  branchContext,
  lockedBranchId,
  onConfirmSwitchBranch,
  onKeepOriginalBranch,
  compact = false,
}: BranchTargetBannerProps) {
  if (!branchContext) return null;
  if (!branchContext.hasMultipleBranches && !branchContext.isBranchAccount && isConcreteBranchId(lockedBranchId)) {
    return null;
  }

  const state = evaluateLockedBranch(branchContext, lockedBranchId);
  const pad = compact ? 'px-3 py-2 text-xs' : 'px-3.5 py-2.5 text-sm';
  const currentIsConcreteActive =
    isConcreteBranchId(state.currentBranchId) &&
    (branchContext.activeBranches.length === 0 ||
      branchContext.activeBranches.some((b) => b.id === state.currentBranchId && b.active !== false));

  if (!state.valid) {
    return (
      <div
        role="alert"
        className={`rounded-xl border border-rose-300 bg-rose-50 text-rose-900 ${pad} flex flex-col gap-2`}
      >
        <div className="flex items-start gap-2 font-semibold">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{state.errorMessage}</span>
        </div>
        {currentIsConcreteActive && onConfirmSwitchBranch && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onConfirmSwitchBranch(state.currentBranchId)}
              className="rounded-lg bg-rose-700 px-3 py-1 text-xs font-bold text-white hover:bg-rose-800"
            >
              تحديد الفرع الحالي: «{state.currentBranchName}»
            </button>
          </div>
        )}
      </div>
    );
  }

  if (state.changed) {
    return (
      <div
        role="alert"
        className={`rounded-xl border border-amber-300 bg-amber-50 text-amber-950 ${pad} flex flex-col gap-2`}
      >
        <div className="flex items-start gap-2 font-semibold">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
          <span>
            تغيّر الفرع المحدد في الشريط العلوي من «{state.targetBranchName}» إلى «{state.currentBranchName}» أثناء فتح النموذج. اختر الفرع المستهدف صراحةً قبل الحفظ:
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onKeepOriginalBranch && (
            <button
              type="button"
              onClick={onKeepOriginalBranch}
              className="rounded-lg border border-amber-400 bg-white px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              الاستمرار على «{state.targetBranchName}»
            </button>
          )}
          {currentIsConcreteActive && onConfirmSwitchBranch && (
            <button
              type="button"
              onClick={() => onConfirmSwitchBranch(state.currentBranchId)}
              className="rounded-lg bg-amber-700 px-3 py-1 text-xs font-bold text-white hover:bg-amber-800"
            >
              نقل العملية إلى «{state.currentBranchName}»
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border border-emerald-200 bg-emerald-50/80 text-emerald-950 ${pad} flex items-center justify-between gap-2`}
    >
      <div className="flex items-center gap-2 font-semibold">
        <Building2 className="h-4 w-4 shrink-0 text-emerald-700" />
        <span>
          الفرع المستهدف: <strong className="font-extrabold">{state.targetBranchName}</strong>
        </span>
      </div>
      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
    </div>
  );
}
