// The triage service's judge: the triage-judge skill is the model's
// instructions, the context is its input, and the reply must be a judgement
// that matches the schema. One repair round at most (D5.5); after that the
// report is unclear. Code decides the outcome (triage.ts).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type TriageContext,
  type TriageJudgement,
  UserError,
  validate,
} from '@graph-rag-kit/tools/lib';
import type { ChatModel } from './providers.js';
import type { Retriever } from './retrieve.js';
import { classify, type TriageResult } from './triage.js';

const SKILL = join('triage-judge', 'SKILL.md');

/** The triage-judge skill: next to the bundle, in the repo's installed skills, or in the kit. */
export function loadJudgeSkill(
  env: NodeJS.ProcessEnv,
  cwd = process.cwd(),
): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    env.TRIAGE_SKILL_PATH,
    join(here, 'skills', SKILL),
    join(cwd, '.agents', 'skills', SKILL),
    // Installed: node_modules/@graph-rag-kit/nx/dist/kit/{bin,skills}.
    join(here, '..', 'skills', SKILL),
    join(here, '..', '..', '..', 'skills', SKILL),
  ].filter((p): p is string => !!p);
  const found = candidates.find((p) => existsSync(p));
  if (!found)
    throw new UserError(
      `the triage-judge skill was not found; looked in ${candidates.join(', ')}`,
    );
  return readFileSync(found, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
}

function parse(reply: string): unknown {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function judgeWithModel(
  chat: ChatModel,
  skill: string,
  context: TriageContext,
): Promise<TriageJudgement> {
  const system = `${skill.trim()}\n\nReply with the JSON object only.`;
  const user = `Context:\n${JSON.stringify(context, null, 2)}`;
  let reply = await chat.complete({ system, user });
  for (let attempt = 0; ; attempt++) {
    const data = parse(reply);
    const problems = data
      ? validate('triage-judgement', { ...(data as object), model: chat.id })
      : ['the reply is not a JSON object'];
    if (!problems.length)
      return { ...(data as TriageJudgement), model: chat.id };
    if (attempt === 1)
      throw new UserError(
        `${chat.id}: the judgement failed its schema twice: ${problems.join('; ')}`,
      );
    reply = await chat.complete({
      system,
      user: `${user}\n\nYour previous reply:\n${reply}\n\nIt failed these checks:\n- ${problems.join('\n- ')}\nReply with the corrected JSON object only.`,
    });
  }
}

export interface ServiceResult extends TriageResult {
  /** Internal only: the code and screens behind the scenarios named. */
  evidence: Awaited<ReturnType<Retriever['evidenceFor']>>;
}

/** The whole triage, as the service runs it: retrieve, judge, decide, attach evidence. */
export async function triageReport(
  retriever: Retriever,
  chat: ChatModel,
  skill: string,
  report: string,
  snapshot?: string,
): Promise<ServiceResult> {
  const context = await retriever.triageContext(report, { snapshot });
  const judgement = await judgeWithModel(chat, skill, context);
  const result = classify(context, judgement);
  return {
    ...result,
    evidence: await retriever.evidenceFor(
      result.scenarios.map((s) => s.version),
    ),
  };
}
