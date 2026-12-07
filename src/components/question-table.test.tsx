// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import { AuthProvider } from "./auth-provider";
import { QuestionTable } from "./question-table";
import type { QuestionLite } from "@/lib/data";

const QUESTIONS: QuestionLite[] = [
  { leetcodeId: 146, title: "LRU Cache", difficulty: "Medium", acceptance: 33.2, frequency: 5.2, link: "https://leetcode.com/problems/lru-cache", company: "amazon", timeframe: "alltime" },
  { leetcodeId: 1, title: "Two Sum", difficulty: "Easy", acceptance: 45.6, frequency: 5.3, link: "https://leetcode.com/problems/two-sum", company: "amazon", timeframe: "alltime" },
  { leetcodeId: 42, title: "Trapping Rain Water", difficulty: "Hard", acceptance: 48.9, frequency: 4.7, link: "https://leetcode.com/problems/trapping-rain-water", company: "amazon", timeframe: "alltime" },
];

function renderTable() {
  render(
    <AuthProvider initialUser={null}>
      <QuestionTable questions={QUESTIONS} />
    </AuthProvider>
  );
}
/** the question titles, in the order the table shows them */
const shown = () =>
  screen.queryAllByRole("listitem").map((li) => within(li).getByRole("link", { name: /^\d+/ }).textContent?.replace(/^\d+/, ""));

beforeEach(() => {
  window.history.replaceState(null, "", "/companies/amazon");
});

describe("QuestionTable", () => {
  it("lists every question, most frequent first", () => {
    renderTable();
    expect(shown()).toEqual(["Two Sum", "LRU Cache", "Trapping Rain Water"]);
    expect(screen.getByText(/^3 questions/)).toBeInTheDocument();
  });

  it("searches by title, in any case, and by problem number", () => {
    renderTable();
    const search = screen.getByRole("textbox", { name: "Search questions" });
    fireEvent.change(search, { target: { value: "lru" } });
    expect(shown()).toEqual(["LRU Cache"]);
    fireEvent.change(search, { target: { value: "42" } });
    expect(shown()).toEqual(["Trapping Rain Water"]);
    fireEvent.change(search, { target: { value: "no such question" } });
    expect(shown()).toEqual([]);
    expect(screen.getByText("No questions match these filters.")).toBeInTheDocument();
  });

  it("filters by level", () => {
    renderTable();
    fireEvent.click(screen.getByRole("tab", { name: "Hard" }));
    expect(shown()).toEqual(["Trapping Rain Water"]);
    expect(screen.getByText(/^1 question/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "All levels" }));
    expect(shown()).toHaveLength(3);
  });

  it("sorts by title, then flips the order", () => {
    renderTable();
    fireEvent.click(screen.getByRole("button", { name: "Sort by question" }));
    expect(shown()).toEqual(["LRU Cache", "Trapping Rain Water", "Two Sum"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort by question, ascending" }));
    expect(shown()).toEqual(["Two Sum", "Trapping Rain Water", "LRU Cache"]);
  });

  it("asks a signed-out visitor to sign in before ticking, and brings them back", () => {
    renderTable();
    fireEvent.click(screen.getByRole("button", { name: "Mark Two Sum as solved" }));
    expect(push).toHaveBeenCalledWith("/sign-in?next=%2Fcompanies%2Famazon");
  });

  it("links each question to LeetCode in a new tab", () => {
    renderTable();
    const link = screen.getByRole("link", { name: "Open Two Sum on LeetCode" });
    expect(link).toHaveAttribute("href", "https://leetcode.com/problems/two-sum");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});
