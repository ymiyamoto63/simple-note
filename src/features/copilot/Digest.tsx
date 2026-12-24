import { useMemo, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { pageUrl } from "../../kit/router";
import type { Decision } from "../decisions/domain/decisions";
import { daysLeft } from "../tasks/domain/due";
import { DIGEST_FORMS, type DigestForm, digestPrompt, pack } from "./domain/material";
import { AskAndSave, useBudget } from "./SavePage";
import { Frame } from "./Steps";

const DAY = 86400_000;
const PERIODS = [7, 14, 30, 90];

type Props = {
  workspace: string;
  /** 新しい順 */
  pages: Page[];
  tasks: { page: Page; task: { text: string }; due: Date | null }[];
  open: { page: Page; d: Decision }[];
  decided: { page: Page; d: Decision }[];
  onClose: () => void;
};

/** ワークスペースの近況を集めて渡し、週報や引き継ぎの文章にする */
export function Digest({ workspace, pages, tasks, open, decided, onClose }: Props) {
  const [form, setForm] = useState<DigestForm>("weekly");
  const [days, setDays] = useState(7);
  const { budget, field } = useBudget();
  const name = DIGEST_FORMS.find((f) => f.form === form)?.name ?? "";
  const today = new Date();
  const recent = useMemo(() => pages.filter((p) => p.updatedAt >= Date.now() - days * DAY), [pages, days]);
  const prompt = useMemo(() => {
    const isRecent = new Set(recent.map((p) => p.id));
    const line = (page: Page, text: string) => ({ text, page: page.title || "無題" });
    const late = tasks.filter((t) => t.due && daysLeft(t.due) < 0);
    const list = digestPrompt({
      workspace,
      form,
      days,
      today,
      late: late.map((t) => line(t.page, t.task.text)),
      tasks: tasks.filter((t) => !late.includes(t)).map((t) => line(t.page, t.task.text)),
      open: open.map((x) => line(x.page, x.d.text)),
      decided: decided.filter((x) => isRecent.has(x.page.id)).map((x) => line(x.page, x.d.text)),
      materials: pack(recent, [], budget).map(({ page, text }) => ({ title: page.title || "無題", url: pageUrl(page.id), updated: new Date(page.updatedAt).toLocaleDateString("ja-JP"), text })),
    });
    return list;
  }, [workspace, form, days, recent, tasks, open, decided, budget]);

  return (
    <Frame title="Copilotで近況をまとめる" onClose={onClose}>
      <div class="copilot-row">
        <label class="copilot-field">
          形
          <select
            value={form}
            onChange={(e) => {
              const f = DIGEST_FORMS.find((x) => x.form === e.currentTarget.value);
              if (!f) return;
              setForm(f.form);
              setDays(f.days);
            }}
          >
            {DIGEST_FORMS.map((f) => (
              <option key={f.form} value={f.form}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label class="copilot-field">
          期間
          <select value={days} onChange={(e) => setDays(Number(e.currentTarget.value))}>
            {PERIODS.map((n) => (
              <option key={n} value={n}>
                この{n}日
              </option>
            ))}
          </select>
        </label>
        {field}
        <span class="muted">
          更新 {recent.length}ページ・やること {tasks.length}件・未決 {open.length}件
        </span>
      </div>
      <AskAndSave prompt={recent.length || tasks.length || open.length ? prompt : null} title={`${workspace.slice(workspace.lastIndexOf("/") + 1)} ${name} ${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`} folder={workspace} />
    </Frame>
  );
}
