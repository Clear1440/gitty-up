/**
 * The repositories `npm run demo` opens: one small shop, stopped at a different kind of
 * conflict in each. Everything is made from scratch, so a demo never needs a real project.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FEATURE = 'feature/checkout';

const CONFIG = {
  'user.name': 'Demo User',
  'user.email': 'demo@example.com',
  // The machine's own git settings must not change how the demo turns out, or stop it.
  'commit.gpgsign': 'false',
  'core.autocrlf': 'false',
  'core.editor': 'true',
  'core.hooksPath': '/dev/null',
};

const shop = ({ tax, label, currency, about, color }) => ({
  'README.md': `# Shop\n\n${about}\n\nRun \`npm start\` to open it.\n`,
  'src/button.css': `.button {\n  color: ${color};\n  padding: 8px;\n}\n`,
  'src/cart.js': `export const TAX_RATE = ${tax};

export function total(items) {
  const sum = items.reduce((all, item) => all + item.price * item.count, 0);
  return sum * (1 + TAX_RATE);
}

export const checkoutLabel = '${label}';

export function formatPrice(price) {
  return price.toFixed(2) + ' ${currency}';
}
`,
});

/** A repository on main, where main and the feature branch disagree in all three files. */
function createDiverged(root, name) {
  const cwd = path.join(root, name);
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const commit = (message, files) => {
    for (const [file, content] of Object.entries(shop(files))) {
      const target = path.join(cwd, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    git('add', '--all');
    git('commit', '--message', message);
  };

  fs.mkdirSync(cwd, { recursive: true });
  git('init', '--initial-branch=main');
  for (const [key, value] of Object.entries(CONFIG)) git('config', key, value);

  commit('Start the shop', {
    tax: 0.2, label: 'Pay', currency: 'USD', about: 'A small shop.', color: 'black',
  });
  git('switch', '--create', FEATURE);
  commit('Redo the checkout', {
    tax: 0.21, label: 'Check out now', currency: 'EUR', about: 'A shop with a quick checkout.', color: 'green',
  });
  git('switch', 'main');
  commit('Polish the cart', {
    tax: 0.19, label: 'Buy', currency: 'USD', about: 'A friendly little shop.', color: 'blue',
  });

  /** Runs a git command that has to stop on conflicts. */
  const conflict = (...args) => {
    try {
      git(...args);
    } catch {
      return;
    }
    throw new Error(`git ${args.join(' ')} should have stopped on conflicts in ${name}`);
  };
  return { cwd, git, conflict };
}

/** Makes each demo repository in `root`, and returns their folders. */
export function createDemoRepositories(root) {
  const merge = createDiverged(root, '1-merge-in-progress');
  merge.conflict('merge', FEATURE);

  const unmerged = createDiverged(root, '2-merge-not-started');

  const cherryPick = createDiverged(root, '3-cherry-pick');
  cherryPick.conflict('cherry-pick', FEATURE);

  const rebase = createDiverged(root, '4-rebase');
  rebase.git('switch', FEATURE);
  rebase.conflict('rebase', 'main');

  return [merge, unmerged, cherryPick, rebase].map(({ cwd }) => cwd);
}
