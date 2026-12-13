// Self-Improvement is the predefined Self-Improvement board (boards/littlewhale/self-improvement.json): the Software
// development board's teams, with a Product team that proposes the stories, working on LittleWhale's own source. Its
// desktop icon and the card of the workspace's overview open the board's window (board-view.js), which asks for the
// teams' models when they lack one and has Start, Pause, and Settings. The icon says when the board is at work: started
// and not paused, from the boards' summaries (GET /api/boards), so between its calls too. See web/README.md,
// "Self-Improvement".

/** The id of the predefined Self-Improvement board. */
export const SELF_IMPROVEMENT_BOARD = "1e0a0240-0000-4000-8000-000000000002";

/** Self-Improvement's icon: a loop arrow around an upward arrow. */
export function selfImprovementSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M52 32a20 20 0 1 1-6-14.3" fill="none" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round"/>
    <path d="M47 6v12H35" fill="none" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="12" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2"/>
    <path d="M32 40V25M26 30l6-6 6 6" fill="none" stroke="#3DDC84" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

/** Open the Self-Improvement board's window; `open` is the board window's opener, given by a test. */
export async function openSelfImprovement(open) {
  const opener = open ?? (await import("/board-view.js")).openBoard;
  return opener(SELF_IMPROVEMENT_BOARD, "Self-Improvement");
}

/**
 * What the icon says of the board from the boards' list (`GET /api/boards`, each with its `summary`): "At work" while
 * it is started and not paused, else null.
 */
export function selfImprovementStatus(boards) {
  const summary = boards.find((board) => board.id === SELF_IMPROVEMENT_BOARD)?.summary;
  return summary && !summary.error && summary.started === true && summary.paused === false ? "At work" : null;
}

/** Show the board's status on its desktop icon `element`: in its small text, marked `at-work`, else its own `detail`. */
export function showSelfImprovementStatus(element, boards, detail) {
  const status = selfImprovementStatus(boards);
  element.querySelector(".icon-detail").textContent = status ?? detail;
  element.classList.toggle("at-work", Boolean(status));
}
