import { pageUrl } from "../../kit/router";
import { state } from "../../store";
import type { Page } from "../../../shared/types";
import { cleanAnswer, localLinks } from "./domain/answer";
import type { Material, Source } from "./domain/material";

/** 選んだページを、題名・リンク・更新日の付いた資料にする */
export const toSources = (materials: Material<Page>[]): Source[] =>
  materials.map(({ page, text }) => ({ title: page.title || "無題", url: pageUrl(page.id), updated: new Date(page.updatedAt).toLocaleDateString("ja-JP"), text }));

/** 答えを、本文に入れる文章にする。このアプリのページへの URL は、題名の付いたリンクになる */
export const answerText = (answer: string) => localLinks(cleanAnswer(answer), (id) => state.pages.get(id)?.title);
