import { LessonFrontmatterSchema, type LessonFrontmatter, type RuntimeKind } from './schemas';

export interface CodeFenceBlock {
  index: number;
  language: string;
  mode: 'runnable' | 'reference' | 'diagram' | 'output' | 'plain';
  runtime?: RuntimeKind;
  dataset?: string;
  label?: string;
  title?: string;
  code: string;
}

export type LessonSegment =
  | { type: 'markdown'; content: string }
  | { type: 'code'; block: CodeFenceBlock };

export interface ParsedLesson {
  frontmatter: LessonFrontmatter;
  body: string;
  segments: LessonSegment[];
  runnableBlocks: CodeFenceBlock[];
}

function parseFrontmatterScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => stripQuotes(item.trim()));
  }
  return stripQuotes(trimmed);
}

function stripQuotes(s: string): string {
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    return s.slice(1, -1);
  }
  return s;
}

export function extractFrontmatter(rawMarkdown: string): {
  data: Record<string, unknown>;
  body: string;
} {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    throw new Error('Markdown lesson must start with YAML frontmatter delimited by ---');
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    throw new Error('Closing --- frontmatter delimiter not found');
  }

  const header = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trimStart();
  const data: Record<string, unknown> = {};
  let currentListKey: string | null = null;

  for (const line of header.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed.startsWith('- ') && currentListKey) {
      const arr = data[currentListKey];
      if (Array.isArray(arr)) {
        arr.push(stripQuotes(trimmed.slice(2).trim()));
      }
      continue;
    }

    currentListKey = null;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const rest = line.slice(colonIdx + 1).trim();
    if (rest === '') {
      data[key] = [];
      currentListKey = key;
    } else {
      data[key] = parseFrontmatterScalar(rest);
    }
  }

  return { data, body };
}

function parseFenceMeta(infoString: string, index: number, code: string): CodeFenceBlock {
  const tokens = infoString.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  const language = (tokens[0] ?? 'text').toLowerCase();
  const attrs: Record<string, string> = {};

  for (const token of tokens.slice(1)) {
    const eqIdx = token.indexOf('=');
    if (eqIdx === -1) {
      attrs[token] = 'true';
    } else {
      const k = token.slice(0, eqIdx).trim();
      const v = stripQuotes(token.slice(eqIdx + 1).trim());
      attrs[k] = v;
    }
  }

  const runnableAttr = attrs['runnable'];
  const referenceAttr = attrs['reference'];
  const diagramAttr = attrs['diagram'];
  let mode: CodeFenceBlock['mode'] = 'plain';
  let runtime: RuntimeKind | undefined;

  if (language === 'diagram' || diagramAttr !== undefined) {
    mode = 'diagram';
  } else if (
    runnableAttr === 'sql' ||
    runnableAttr === 'snowflake' ||
    runnableAttr === 'python' ||
    runnableAttr === 'pyspark'
  ) {
    mode = 'runnable';
    runtime = runnableAttr;
  } else if (referenceAttr !== undefined) {
    mode = 'reference';
  } else if (
    tokens.length === 0 ||
    language === 'text' ||
    language === 'plaintext' ||
    language === 'output'
  ) {
    mode = 'output';
  }

  return {
    index,
    language,
    mode,
    runtime,
    dataset: attrs['dataset'],
    label: attrs['label'] ?? (referenceAttr && referenceAttr !== 'true' ? referenceAttr : undefined),
    title: attrs['title'] ?? attrs['label'],
    code,
  };
}

export function parseLessonMarkdown(rawMarkdown: string): ParsedLesson {
  const { data, body } = extractFrontmatter(rawMarkdown);
  const frontmatter = LessonFrontmatterSchema.parse(data);

  const lines = body.split('\n');
  const segments: LessonSegment[] = [];
  const runnableBlocks: CodeFenceBlock[] = [];
  let mdBuffer: string[] = [];
  let inFence = false;
  let fenceInfo = '';
  let codeBuffer: string[] = [];
  let blockIndex = 0;

  const flushMarkdown = () => {
    const text = mdBuffer.join('\n').trim();
    if (text) {
      segments.push({ type: 'markdown', content: text });
    }
    mdBuffer = [];
  };

  for (const line of lines) {
    if (!inFence && line.trimStart().startsWith('```')) {
      flushMarkdown();
      inFence = true;
      fenceInfo = line.trimStart().slice(3).trim();
      codeBuffer = [];
      continue;
    }

    if (inFence && line.trim() === '```') {
      const block = parseFenceMeta(fenceInfo, blockIndex++, codeBuffer.join('\n'));
      segments.push({ type: 'code', block });
      if (block.mode === 'runnable') {
        runnableBlocks.push(block);
      }
      inFence = false;
      fenceInfo = '';
      codeBuffer = [];
      continue;
    }

    if (inFence) {
      codeBuffer.push(line);
    } else {
      mdBuffer.push(line);
    }
  }

  if (inFence) {
    const block = parseFenceMeta(fenceInfo, blockIndex++, codeBuffer.join('\n'));
    segments.push({ type: 'code', block });
    if (block.mode === 'runnable') {
      runnableBlocks.push(block);
    }
  } else {
    flushMarkdown();
  }

  return {
    frontmatter,
    body,
    segments,
    runnableBlocks,
  };
}
