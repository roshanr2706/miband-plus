import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { CJK_RE } from '../lib/remoteError';

/**
 * Every source file (all packages, outside locales and tests) whose string literals, JSX text or
 * regexes contain Chinese, with the reason that is safe for the English UI. Comments are ignored.
 * A new file here needs the same care: Chinese text must be shown only when a Chinese language
 * is selected.
 */
const ALLOWED: Record<string, string> = {
  'packages/web/src/components/DatePickerPopover.tsx': 'weekday and month names, used only when isChineseLang(lang)',
  'packages/web/src/components/ErrorBoundary.tsx': 'error page text for zh-TW / zh-CN, picked by resolveInitialLang()',
  'packages/web/src/components/MetricComparisonCard.tsx': "list separator '、', used only for Chinese",
  'packages/web/src/components/settings/MiAccountCard.tsx': 'region names for zh-TW / zh-CN, picked by lang',
  'packages/web/src/lib/analytics/errorClassifier.ts': "regexes that recognise Xiaomi's Chinese errors (input, never shown)",
  'packages/web/src/lib/i18n.ts': 'native language names, shown only in Chinese UIs (see languageLabel)',
};

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

function filesWithCjkLiterals(): string[] {
  const files = execFileSync('git', ['ls-files', 'packages/*/src/*'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(ts|tsx|mts)$/.test(f) && !/\/locales\//.test(f) && !/__tests__\/|\.test\.tsx?$/.test(f));
  const found = new Set<string>();
  for (const f of files) {
    const text = readFileSync(repoRoot + f, 'utf8');
    if (!CJK_RE.test(text)) continue;
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node): void => {
      if (
        (ts.isStringLiteralLike(n) ||
          ts.isTemplateHead(n) ||
          ts.isTemplateMiddle(n) ||
          ts.isTemplateTail(n) ||
          ts.isJsxText(n) ||
          ts.isRegularExpressionLiteral(n)) &&
        CJK_RE.test(n.getText(sf))
      ) {
        found.add(f);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return [...found].sort();
}

describe('Chinese text in source code', () => {
  it('appears only in reviewed files outside the locale dictionaries', () => {
    expect(filesWithCjkLiterals()).toEqual(Object.keys(ALLOWED).sort());
  });
});
