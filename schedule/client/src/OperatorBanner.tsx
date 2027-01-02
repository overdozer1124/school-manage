import type { BootstrapData } from "./types";

/**
 * The standing notice of an operator's entry (Issue #417): while
 * the session is a platform operator's entry into a school, every
 * signed-in screen says so, with the school's name, so that whose
 * table is being changed is never mistaken. An ordinary session
 * draws nothing. It only tells — what the session may do is the
 * platform's judgment and the role's, never this mark's.
 *
 * It stands before the screen's <main>, not inside it, so that it
 * sticks to the top for the whole page; theme.css takes its height
 * off the lengths the screens measure from the window.
 */
export function OperatorBanner({ bootstrap }: { bootstrap: BootstrapData | null | undefined }) {
  if (bootstrap?.operatorEntry !== true) return null;
  // A school whose name did not arrive is still told apart by id.
  const text = `運営者として入室中：${bootstrap.school.name ?? bootstrap.school.id}`;
  return (
    <div className="operator-banner" role="region" aria-label="運営者の入室" title={text}>
      {text}
    </div>
  );
}
