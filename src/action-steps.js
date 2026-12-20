// action-steps.js
// ------------------------------------------------------------
// ⚡ The apps and music steps of an action, run in the main process.
//
//   renderer ── actions:step(id, index) ──► main.js ──► runStep(action, step)
//
// main.js reads the action file again itself (by id), so the window can't
// slip in an admin app that isn't in the file's allow-admin list.
//
//   open Discord                  Desk service on            no Yes/No (you wrote it)
//   open "MSI Afterburner" admin  in allow-admin + Yes/No    then Windows' own UAC box
//   control Notepad "type hi"     Computer control on        sent to Neko, who clicks/types
//   play local "lofi"             🎶 My music on             music_local_play tool
//   download music <link>         🎶 My music on             music_download tool (Yes/No)
// ------------------------------------------------------------

const appKey = (t) => String(t || '').toLowerCase().replace(/\.(lnk|url|exe)$/, '').replace(/[^a-z0-9]+/g, ' ').trim();

const fail = (label, why) => ({ label, result: `Error: ${why}`, error: true });

// deps: { ask(question) -> Promise<bool>, enabled: {service: bool}, desk, runTool(name, args, ask, enabled) }
async function runStep(action, step, deps) {
  const { ask, enabled, desk, runTool } = deps;
  if (step.type === 'open') {
    const label = step.admin ? '🛡️ Open as administrator' : '🚀 Open app';
    if (!enabled.desk) return fail(label, 'the Desk service is turned off in Settings → Services.');
    try {
      await desk.appCheck({ name: step.arg });
      if (!step.admin) return { label, result: await desk.appOpen({ name: step.arg }) };
      if (!(action.allowAdmin || []).map(appKey).includes(appKey(step.arg))) {
        return fail(label, `${step.arg} is not in this action's allow-admin list.`);
      }
      const found = desk.findApp(step.arg);
      if (!(await ask(`🛡️ Open ${found.name} as ADMINISTRATOR?\n\n${found.target}\n\nWindows will ask once more (UAC).`))) {
        return fail(label, 'you said no.');
      }
      return { label, result: await desk.appOpenAdmin({ name: step.arg }) };
    } catch (err) { return fail(label, err.message); }
  }
  if (step.type === 'control') {
    const label = '🖱️ Computer control';
    if (!enabled.control) return fail(label, 'Computer control is turned off in Settings → Services.');
    return { label, result: `Asked Neko to use ${step.app}.`, ask: `Use Computer control on the "${step.app}" window (open it with app_open first if it isn't open): ${step.arg}` };
  }
  if (step.type === 'play' || step.type === 'download') {
    const tool = step.type === 'play' ? 'music_local_play' : 'music_download';
    const args = step.type === 'play' ? { query: step.arg } : { url: step.arg };
    const result = String(await runTool(tool, args, ask, enabled));
    return { label: step.type === 'play' ? '🎶 Play my music' : '⬇️ Download music', result, error: /^Error:|^The user said no/.test(result) };
  }
  return fail('Action', `"${step.type}" is not an apps or music step.`);
}

module.exports = { runStep, appKey };
