/**
 * Date range slider — dual-handle with named checkpoints.
 * Opening the control preserves the current selection, including all dates.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFilterStore } from "@/stores/filterStore";

// Checkpoint offsets in days from today
const CHECKPOINTS = [0, 1, 7, 30, 90, 365];
const LABELS = ["Today", "Tomorrow", "1 wk", "1 mon", "3 mon", "All"];

function addDays(base: Date, n: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseLocalDate(iso: string): Date {
  const [y, m, day] = iso.split("-").map(Number);
  return new Date(y, m - 1, day);
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

interface DatePaginationProps {
  className?: string;
}

export const DatePagination: React.FC<DatePaginationProps> = ({
  className = "",
}) => {
  const { filters, updateFilter, clearFilter } = useFilterStore();
  const today = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);
  const maxOffset = CHECKPOINTS[CHECKPOINTS.length - 1];

  // Derive current start/end offsets from filter store
  const startOffset = useMemo(() => {
    if (!filters.dateRange?.startDate) return 0;
    const diff = Math.round(
      (parseLocalDate(filters.dateRange.startDate).getTime() -
        today.getTime()) /
        86400000
    );
    return clamp(diff, 0, maxOffset);
  }, [filters.dateRange?.startDate, today, maxOffset]);

  const endOffset = useMemo(() => {
    // No endDate means "All" is selected (filter was cleared)
    if (!filters.dateRange?.endDate) return maxOffset;
    const diff = Math.round(
      (parseLocalDate(filters.dateRange.endDate).getTime() - today.getTime()) /
        86400000
    );
    return clamp(diff, 0, maxOffset);
  }, [filters.dateRange?.endDate, today, maxOffset]);

  const [dragging, setDragging] = useState<"start" | "end" | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  // Even spacing: each checkpoint occupies an equal segment of the track
  const n = CHECKPOINTS.length;
  const offsetToPercent = (offset: number): number => {
    for (let i = 0; i < n - 1; i++) {
      if (offset <= CHECKPOINTS[i + 1]) {
        const t =
          (offset - CHECKPOINTS[i]) / (CHECKPOINTS[i + 1] - CHECKPOINTS[i]);
        return ((i + t) / (n - 1)) * 100;
      }
    }
    return 100;
  };
  const percentToOffset = useCallback(
    (pct: number): number => {
      const p = clamp(pct, 0, 100);
      for (let i = 0; i < n - 1; i++) {
        const lo = (i / (n - 1)) * 100;
        const hi = ((i + 1) / (n - 1)) * 100;
        if (p <= hi) {
          const t = (p - lo) / (hi - lo);
          return Math.round(
            CHECKPOINTS[i] + t * (CHECKPOINTS[i + 1] - CHECKPOINTS[i])
          );
        }
      }
      return CHECKPOINTS[n - 1];
    },
    [n]
  );

  // Snap to nearest checkpoint
  const snapToCheckpoint = (offset: number) => {
    return CHECKPOINTS.reduce((best, cp) =>
      Math.abs(cp - offset) < Math.abs(best - offset) ? cp : best
    );
  };

  const getOffsetFromEvent = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track) return 0;
      const { left, width } = track.getBoundingClientRect();
      const pct = clamp((clientX - left) / width, 0, 1) * 100;
      return percentToOffset(pct);
    },
    [percentToOffset]
  );

  const applyOffsets = useCallback(
    (s: number, e: number, snap = true) => {
      const start = snap ? snapToCheckpoint(Math.min(s, e)) : Math.min(s, e);
      const end = snap ? snapToCheckpoint(Math.max(s, e)) : Math.max(s, e);
      if (start === 0 && end === maxOffset) {
        clearFilter("dateRange");
      } else {
        updateFilter("dateRange", {
          startDate: toISO(addDays(today, start)),
          endDate: toISO(addDays(today, end)),
        });
      }
    },
    [today, maxOffset, clearFilter, updateFilter]
  );

  const handleDateKey = (
    event: React.KeyboardEvent<HTMLDivElement>,
    handle: "start" | "end"
  ) => {
    const value = handle === "start" ? startOffset : endOffset;
    let requested: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        requested = value - 1;
        break;
      case "ArrowRight":
      case "ArrowUp":
        requested = value + 1;
        break;
      case "PageUp":
        requested = CHECKPOINTS.find((cp) => cp > value) ?? maxOffset;
        break;
      case "PageDown":
        requested = CHECKPOINTS.filter((cp) => cp < value).at(-1) ?? 0;
        break;
      case "Home":
        requested = handle === "start" ? 0 : startOffset;
        break;
      case "End":
        requested = handle === "start" ? endOffset : maxOffset;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = clamp(
      requested,
      handle === "start" ? 0 : startOffset,
      handle === "start" ? endOffset : maxOffset
    );
    if (handle === "start") applyOffsets(next, endOffset, false);
    else applyOffsets(startOffset, next, false);
  };

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!dragging) return;
      const offset = getOffsetFromEvent(e.clientX);
      if (dragging === "start") applyOffsets(offset, endOffset);
      else applyOffsets(startOffset, offset);
    },
    [dragging, getOffsetFromEvent, startOffset, endOffset, applyOffsets]
  );

  const handleMouseUp = useCallback(() => setDragging(null), []);

  const handleTouchMove = useCallback(
    (e: TouchEvent) => {
      if (!dragging) return;
      const offset = getOffsetFromEvent(e.touches[0].clientX);
      if (dragging === "start") applyOffsets(offset, endOffset);
      else applyOffsets(startOffset, offset);
    },
    [dragging, getOffsetFromEvent, startOffset, endOffset, applyOffsets]
  );

  useEffect(() => {
    if (!dragging) return;
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("touchmove", handleTouchMove, { passive: true });
    window.addEventListener("touchend", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleMouseUp);
    };
  }, [dragging, handleMouseMove, handleMouseUp, handleTouchMove]);

  const selectCheckpoint = (offset: number) => {
    const snapped = snapToCheckpoint(offset);
    const distToStart = Math.abs(snapped - startOffset),
      distToEnd = Math.abs(snapped - endOffset);
    if (distToStart <= distToEnd) applyOffsets(snapped, endOffset);
    else applyOffsets(startOffset, snapped);
  };

  const startPct = offsetToPercent(startOffset);
  const endPct = offsetToPercent(endOffset);

  const startLabel =
    !filters.dateRange?.startDate ||
    filters.dateRange.startDate === toISO(today)
      ? "Today"
      : filters.dateRange.startDate.slice(5).replace("-", "/");
  const endLabel =
    filters.dateRange?.endDate?.slice(5).replace("-", "/") ?? "All";

  return (
    <div className={`select-none ${className}`}>
      {/* Range label */}
      <div className="flex items-center justify-between mb-2 text-xs text-gray-500 dark:text-gray-400">
        <span className="font-medium text-gray-700 dark:text-gray-200">
          {startLabel}
        </span>
        <span className="text-gray-400 dark:text-gray-500">→</span>
        <span className="font-medium text-gray-700 dark:text-gray-200">
          {endLabel}
        </span>
        {(filters.dateRange?.startDate || filters.dateRange?.endDate) && (
          <button
            type="button"
            aria-label="Clear date range"
            onClick={() => clearFilter("dateRange")}
            className="ml-2 text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            ✕
          </button>
        )}
      </div>

      {/* Track — tall enough for labels below the line */}
      <div
        ref={trackRef}
        className="relative cursor-pointer mx-2"
        style={{ height: "40px" }}
        onClick={(e) => {
          const offset = getOffsetFromEvent(e.clientX);
          selectCheckpoint(offset);
        }}
      >
        {/* Background rail — vertically centred at 8px from top */}
        <div
          className="absolute inset-x-0 h-1.5 bg-gray-200 dark:bg-gray-600 rounded-full"
          style={{ top: "7px" }}
        />

        {/* Active range fill */}
        <div
          className="absolute h-1.5 bg-blue-500 dark:bg-blue-400 rounded-full"
          style={{
            top: "7px",
            left: `${startPct}%`,
            right: `${100 - endPct}%`,
          }}
        />

        {/* Checkpoint ticks — dot absolutely on rail centre, label below */}
        {CHECKPOINTS.map((cp, i) => {
          const pct = offsetToPercent(cp);
          const inside = cp >= startOffset && cp <= endOffset;
          return (
            <React.Fragment key={cp}>
              {/* Rail centre = 7.75px; dot is 6px (w-1.5) → top = 7.75 - 3 = 4.75px */}
              <div
                className={`absolute w-1.5 h-1.5 rounded-full ${inside ? "bg-blue-500 dark:bg-blue-400" : "bg-gray-500 dark:bg-gray-500"}`}
                style={{
                  top: "10px",
                  left: `${pct}%`,
                  transform: "translateX(-50%) translateY(-50%)",
                }}
              />
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  selectCheckpoint(cp);
                }}
                className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 absolute text-[9px] leading-none text-gray-500 dark:text-gray-400 whitespace-nowrap"
                style={{
                  top: "22px",
                  left: `${pct}%`,
                  transform: "translateX(-50%)",
                }}
              >
                {LABELS[i]}
              </button>
            </React.Fragment>
          );
        })}

        {/* Start handle — centred on rail */}
        <div
          className="absolute w-4 h-4 bg-white dark:bg-gray-200 border-2 border-blue-500 rounded-full shadow cursor-grab active:cursor-grabbing z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          style={{
            top: "2px",
            left: `${startPct}%`,
            transform: "translateX(-50%)",
          }}
          role="slider"
          aria-label="Start date"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={endOffset}
          aria-valuenow={startOffset}
          aria-valuetext={toISO(addDays(today, startOffset))}
          tabIndex={0}
          onKeyDown={(event) => handleDateKey(event, "start")}
          onMouseDown={() => setDragging("start")}
          onTouchStart={() => setDragging("start")}
        />

        {/* End handle */}
        <div
          className="absolute w-4 h-4 bg-white dark:bg-gray-200 border-2 border-blue-500 rounded-full shadow cursor-grab active:cursor-grabbing z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          style={{
            top: "2px",
            left: `${endPct}%`,
            transform: "translateX(-50%)",
          }}
          role="slider"
          aria-label="End date"
          aria-orientation="horizontal"
          aria-valuemin={startOffset}
          aria-valuemax={maxOffset}
          aria-valuenow={endOffset}
          aria-valuetext={
            !filters.dateRange?.endDate
              ? "All future dates"
              : toISO(addDays(today, endOffset))
          }
          tabIndex={0}
          onKeyDown={(event) => handleDateKey(event, "end")}
          onMouseDown={() => setDragging("end")}
          onTouchStart={() => setDragging("end")}
        />
      </div>
    </div>
  );
};
