/**
 * Lumen Study's first launch on a machine that already has LearnHarness:
 * copy LearnHarness's app data into Lumen Study's own folder once, so the
 * learner keeps their sessions, graph and sign-ins (owner, 2026-12-05).
 * After that the two apps never share files; LearnHarness's copy is only
 * read, never changed.
 *
 * Runs once Lumen Study holds its single-instance lock (Chromium has
 * already created its own files in userData by then, so "first launch"
 * means: no data folder and no auth.json yet).
 */
const fs = require("node:fs");
const path = require("node:path");

/** What is the app's own state; Chromium caches and logs stay behind. */
const ENTRIES = ["data", "auth.json", "startup-message-dismissals.json"];
const CREDENTIALS = /^[a-z0-9-]+-credentials\.json$/;

function inheritLearnHarnessData({ userData, sourceDir, log = () => {} }) {
	if (fs.existsSync(path.join(userData, "data")) || fs.existsSync(path.join(userData, "auth.json"))) return false;
	if (!fs.existsSync(path.join(sourceDir, "data"))) return false;
	const names = fs.readdirSync(sourceDir).filter((name) => ENTRIES.includes(name) || CREDENTIALS.test(name));
	for (const name of names) {
		fs.cpSync(path.join(sourceDir, name), path.join(userData, name), { recursive: true, force: false, errorOnExist: false, preserveTimestamps: true });
	}
	log(`copied LearnHarness data from ${sourceDir}: ${names.join(", ")}`);
	return true;
}

module.exports = { inheritLearnHarnessData };
