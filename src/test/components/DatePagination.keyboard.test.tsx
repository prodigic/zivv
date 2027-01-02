import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DatePagination } from "@/components/ui/DatePagination";
import { useFilterStore } from "@/stores/filterStore";
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2024, 0, 15, 12));
  useFilterStore.getState().clearFilters();
});
afterEach(() => {
  cleanup();
  useFilterStore.getState().clearFilters();
  vi.useRealTimers();
});
it("moves a start date by one day from the keyboard and keeps the end date", () => {
  useFilterStore.getState().updateFilter("dateRange", {
    startDate: "2024-01-16",
    endDate: "2024-01-22",
  });
  render(<DatePagination />);
  const start = screen.getByRole("slider", { name: "Start date" });
  expect(start).toHaveAttribute("tabindex", "0");
  expect(start).toHaveAttribute("aria-valuenow", "1");
  fireEvent.keyDown(start, { key: "ArrowRight" });
  expect(start).toHaveAttribute("aria-valuenow", "2");
  expect(start).toHaveAttribute("aria-valuetext", "2024-01-17");
  expect(useFilterStore.getState().syncToURL().get("startDate")).toBe(
    "2024-01-17"
  );
  expect(useFilterStore.getState().syncToURL().get("endDate")).toBe(
    "2024-01-22"
  );
});

it("moves the end date between adjacent checkpoints with Page keys", () => {
  useFilterStore.getState().updateFilter("dateRange", {
    startDate: "2024-01-16",
    endDate: "2024-02-14",
  });
  render(<DatePagination />);
  const end = screen.getByRole("slider", { name: "End date" });
  fireEvent.keyDown(end, { key: "PageDown" });
  expect(end).toHaveAttribute("aria-valuenow", "7");
  expect(useFilterStore.getState().syncToURL().get("endDate")).toBe(
    "2024-01-22"
  );
  fireEvent.keyDown(end, { key: "PageUp" });
  expect(end).toHaveAttribute("aria-valuenow", "30");
  expect(useFilterStore.getState().syncToURL().get("endDate")).toBe(
    "2024-02-14"
  );
});

it("uses Home and End without crossing handles and clears the full range", () => {
  useFilterStore.getState().updateFilter("dateRange", {
    startDate: "2024-01-16",
    endDate: "2024-01-22",
  });
  render(<DatePagination />);
  const start = screen.getByRole("slider", { name: "Start date" }),
    end = screen.getByRole("slider", { name: "End date" });
  fireEvent.keyDown(end, { key: "Home" });
  expect(end).toHaveAttribute("aria-valuenow", "1");
  fireEvent.keyDown(end, { key: "ArrowDown" });
  expect(end).toHaveAttribute("aria-valuenow", "1");
  fireEvent.keyDown(start, { key: "ArrowRight" });
  expect(start).toHaveAttribute("aria-valuenow", "1");
  fireEvent.keyDown(start, { key: "End" });
  expect(start).toHaveAttribute("aria-valuenow", "1");
  fireEvent.keyDown(start, { key: "Home" });
  expect(start).toHaveAttribute("aria-valuenow", "0");
  fireEvent.keyDown(end, { key: "End" });
  expect(end).toHaveAttribute("aria-valuenow", "365");
  expect(end).toHaveAttribute("aria-valuetext", "All future dates");
  expect(useFilterStore.getState().syncToURL().has("startDate")).toBe(false);
  expect(useFilterStore.getState().syncToURL().has("endDate")).toBe(false);
});

it("exposes focusable named checkpoints without a second track selection", () => {
  useFilterStore.getState().updateFilter("dateRange", {
    startDate: "2024-01-15",
    endDate: "2024-01-22",
  });
  render(<DatePagination />);
  const button = screen.getByRole("button", { name: "Tomorrow", exact: true });
  button.focus();
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("type", "button");
  fireEvent.click(button);
  expect(useFilterStore.getState().syncToURL().get("startDate")).toBe(
    "2024-01-16"
  );
  expect(useFilterStore.getState().syncToURL().get("endDate")).toBe(
    "2024-01-22"
  );
});
