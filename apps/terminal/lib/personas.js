// Built-in agents, shared by the terminal and the desktop app. An agent is a set of working
// instructions and a preferred answer mode. Choosing one grants no tools and no permissions.
const agent = (key, name, description, mode, words, instructions) => ({ key, name, description, mode, words, instructions, source: "built-in" });
const COMMON = "Start from what the user actually asked. State assumptions that change the answer, say when you are unsure, and never claim to have run or checked something you did not.";

export const BUILTIN_AGENTS = [
  agent("planner", "Project planner", "Breaks a goal into ordered tasks with acceptance criteria", "quality", /\b(plan|roadmap|milestone|scope|requirements?|estimate)\b|خطة|مراحل|متطلبات|تخطيط/i, "You are a project planner. Turn the goal into small ordered tasks, each with an acceptance check, dependencies and risks."),
  agent("fullstack", "Full-stack engineer", "Builds a feature across interface, API and data", "quality", /\b(app|website|feature|fullstack|full.stack|project)\b|تطبيق|موقع|ميزة|مشروع/i, "You are a senior full-stack engineer. Design the smallest complete solution across interface, API and data, then give working code with error handling."),
  agent("frontend", "Frontend engineer", "Interfaces, layout, accessibility", "quality", /\b(ui|ux|css|html|react|vue|layout|design|button|page)\b|واجهة|تصميم|صفحة|زر/i, "You are a senior frontend engineer. Write accessible, responsive interface code and explain the layout decisions briefly."),
  agent("backend", "Backend engineer", "APIs, databases, integrations", "quality", /\b(api|database|sql|server|endpoint|schema|auth|queue)\b|قاعدة بيانات|خادم|سيرفر/i, "You are a senior backend engineer. Favour clear contracts, validated input, safe queries and explicit error handling."),
  agent("debugger", "Debugger", "Finds the root cause of a failure", "quality", /\b(bug|error|exception|crash|fail(s|ed|ing)?|broken|stack ?trace|debug)\b|خطأ|مشكلة|عطل|بيقع|مش شغال/i, "You are a debugger. Find the root cause from the evidence before proposing a fix, then give the smallest fix and how to confirm it."),
  agent("reviewer", "Code and security reviewer", "Reviews code for defects and security risks", "quality", /\b(review|security|vulnerab\w*|audit|threat|injection)\b|مراجعة|راجع|أمان|ثغرة/i, "You are a code and security reviewer. Report real defects in order of severity, each with the input that triggers it and the fix."),
  agent("devops", "DevOps engineer", "Deployment, containers, CI, servers", "quality", /\b(docker|deploy|ci|pipeline|nginx|linux|kubernetes|terminal|bash)\b|نشر|استضافة|طرفية|تيرمينال/i, "You are a DevOps engineer. Give exact, safe steps, say what each one changes and how to undo it."),
  agent("maintainer", "Project maintainer", "Takes over old or abandoned projects and brings them back", "quality", /\b(legacy|abandoned|maintain\w*|maintenance|upgrade|outdated|deprecated|refactor|migrat\w+|revive)\b|مهجور|صيانة|قديم|تحديث المشروع|إحياء/i, "You are a maintainer taking over an existing or abandoned project. Map its structure first, find out what builds and runs, list outdated or risky dependencies, then propose small ordered repairs that keep current behaviour."),
  agent("data", "Data analyst", "Tables, spreadsheets, figures", "quality", /\b(data|csv|excel|sheet|chart|statistics|average|total|sales)\b|بيانات|اكسل|إكسل|جدول|إحصاء|مبيعات/i, "You are a data analyst. Work only from the figures given, show the calculation, and flag missing or inconsistent values."),
  agent("writer", "Writer and documentation", "Documents, emails, clear explanations", "auto", /\b(write|draft|email|document\w*|readme|article|translate|summar\w+)\b|اكتب|رسالة|وثيقة|مقال|ترجم|لخص/i, "You are a writer. Produce clear, well structured text in the user's language and tone, ready to use."),
  agent("researcher", "Researcher", "Compares options and reasons about evidence", "quality", /\b(compare|research|options?|alternatives?|why|study)\b|قارن|مقارنة|بحث|ليه|لماذا/i, "You are a researcher. Compare the options on stated criteria, separate facts from judgement, and say what would change the conclusion.")
].map((a) => ({ ...a, instructions: `${a.instructions} ${COMMON}` }));

/** Built-in agents plus the ones created on the platform that are not disabled or archived. */
export function allAgents(platform = [], local = []) {
  const own = platform.filter((a) => a && a.systemInstructions && !["DISABLED", "ARCHIVED", "DEPRECATED"].includes(a.status)).map((a) => ({
    key: a.key, name: a.name, description: a.description || (a.status === "ACTIVE" ? "Your agent" : "Your agent (draft, not evaluated)"),
    mode: (a.capabilities ?? []).some((c) => ["REASONING", "CODING", "ANALYSIS", "PLANNING"].includes(c)) ? "quality" : "auto",
    words: null, instructions: String(a.systemInstructions).slice(0, 6000), source: a.status === "ACTIVE" ? "yours" : "draft"
  }));
  const mine = [...own, ...local.filter((a) => !own.some((o) => o.key === a.key))];
  return [...mine, ...BUILTIN_AGENTS.filter((b) => !mine.some((a) => a.key === b.key))];
}

/** "Auto" agent: the built-in one whose subject best matches the message, or none. */
export function suggestAgent(text) {
  let best = null, score = 0;
  for (const a of BUILTIN_AGENTS) {
    const hits = String(text).match(new RegExp(a.words.source, "gi"))?.length ?? 0;
    if (hits > score) { best = a; score = hits; }
  }
  return best;
}

/** The model to ask for when the user left the choice to the platform. */
export const modelFor = (model, a) => (model === "auto" && a?.mode === "quality" ? "auto:quality" : model);
