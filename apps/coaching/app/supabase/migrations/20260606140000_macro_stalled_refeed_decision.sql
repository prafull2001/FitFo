-- 2026-06-06 R10 fix: extend macro_adjustments.decision CHECK to allow
-- the stalled_refeed value introduced by R9's macro-engine plateau response.
--
-- Without this, the engine flips changeKind to 'stalled_refeed' for a cutter
-- on a 3rd consecutive cut, but the audit row insert fails the CHECK silently
-- (insertAdjustmentRow returns null on error). Net effect: the refeed math
-- applies to client_macros but no macro_adjustments row is written, so the
-- next week's lastTwo lookup still sees two 'cut_macros' decisions and the
-- engine permanently re-triggers refeed instead of resuming the cut.

alter table macro_adjustments
  drop constraint if exists macro_adjustments_decision_check;

alter table macro_adjustments
  add constraint macro_adjustments_decision_check
  check (decision in (
    'cut_macros',
    'raise_macros',
    'hold',
    'insufficient_data',
    'low_adherence_flag_only',
    'stalled_refeed'
  ));
