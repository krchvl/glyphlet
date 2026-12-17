import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, '..');

const targetDir = process.argv[2];

if (!targetDir) {
	console.error('Usage: node scripts/generate-third-party-notices.mjs <built-target-dir>');
	process.exit(1);
}

function sanitizeFileName(name) {
	return name.replace(/\//g, '__').replace(/^@/, '');
}

async function findLicenseFile(packagePath) {
	let entries;

	try {
		entries = await readdir(packagePath);
	} catch {
		return null;
	}

	const licenseName = entries.find((entry) => /^licen[cs]e/i.test(entry));

	return licenseName ? join(packagePath, licenseName) : null;
}

const licenseGroups = JSON.parse(
	execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], {
		cwd: repoRoot,
		encoding: 'utf8',
	}),
);

const entries = [];

for (const [groupLicense, packages] of Object.entries(licenseGroups)) {
	for (const entry of packages) {
		entries.push({
			name: entry.name,
			version: entry.versions.join(', '),
			license: entry.license ?? groupLicense,
			packagePath: entry.paths[0] ?? null,
		});
	}
}

entries.sort((a, b) => a.name.localeCompare(b.name));

const licensesDir = join(targetDir, 'LICENSES');

await mkdir(licensesDir, { recursive: true });
await copyFile(join(repoRoot, 'LICENSE'), join(targetDir, 'LICENSE'));

for (const entry of entries) {
	if (entry.packagePath === null) {
		continue;
	}

	const licenseFile = await findLicenseFile(entry.packagePath);

	if (licenseFile === null) {
		continue;
	}

	await copyFile(licenseFile, join(licensesDir, `${sanitizeFileName(entry.name)}.txt`));
}

for (const fileName of await readdir(join(repoRoot, 'LICENSES'))) {
	await copyFile(join(repoRoot, 'LICENSES', fileName), join(licensesDir, fileName));
}

const baseNotices = await readFile(join(repoRoot, 'THIRD_PARTY_NOTICES.md'), 'utf8');

const inventoryLines = entries.map(
	(entry) => `- \`${entry.name}\` ${entry.version} — ${entry.license}`,
);

const content = [
	baseNotices.trimEnd(),
	'',
	'## Production Dependencies',
	'',
	'Generated from `pnpm licenses list --prod` at build time. Each entry also ships its',
	'verbatim license text under `LICENSES/<package>.txt`.',
	'',
	...inventoryLines,
	'',
].join('\n');

await writeFile(join(targetDir, 'THIRD_PARTY_NOTICES.md'), content);

console.log(`Third-party notices written to ${targetDir} (${entries.length} production packages).`);
