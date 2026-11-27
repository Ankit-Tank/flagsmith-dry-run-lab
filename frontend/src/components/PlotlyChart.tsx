import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import type { Config, Data, Layout, PlotMouseEvent } from "plotly.js-dist-min";

const LazyPlotlyPlot = lazy(() => import("./PlotlyPlot"));

export interface ChartSkeletonProps {
  height: number;
}

export function ChartSkeleton({ height }: ChartSkeletonProps) {
  return (
    <div
      role="status"
      aria-label="Loading chart"
      style={{ height }}
      className="flex w-full animate-pulse flex-col justify-between rounded-md border border-border bg-panel/60 p-4"
    >
      <div className="h-3 w-40 rounded bg-border/80" />
      <div className="my-auto grid grid-cols-3 gap-4">
        <div className="h-24 rounded bg-border/60" />
        <div className="h-24 rounded bg-border/60" />
        <div className="h-24 rounded bg-border/60" />
      </div>
      <div className="h-3 w-56 rounded bg-border/80" />
    </div>
  );
}

export interface PlotlyChartProps {
  data: Data[];
  layout?: Partial<Layout>;
  config?: Partial<Config>;
  height?: number;
  ariaLabel: string;
  textAlternative: ReactNode;
  onClick?: (event: PlotMouseEvent) => void;
  className?: string;
}

const DARK_FONT = {
  family: "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
  color: "#f4f4f5",
  size: 12,
} as const;

export function PlotlyChart({
  data,
  layout,
  config,
  height = 380,
  ariaLabel,
  textAlternative,
  onClick,
  className = "",
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }

    let rafId = 0;
    const observer = new ResizeObserver(() => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        window.dispatchEvent(new Event("resize"));
      });
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const mergedLayout = useMemo<Partial<Layout>>(
    () => ({
      autosize: true,
      height,
      paper_bgcolor: "transparent",
      plot_bgcolor: "transparent",
      font: {
        ...DARK_FONT,
        ...(layout?.font ?? {}),
      },
      hoverlabel: {
        bgcolor: "#171b24",
        bordercolor: "#252b38",
        font: {
          color: "#f4f4f5",
          size: 12,
        },
        ...(layout?.hoverlabel ?? {}),
      },
      margin: {
        t: 24,
        r: 16,
        b: 24,
        l: 16,
        ...(layout?.margin ?? {}),
      },
      ...layout,
    }),
    [height, layout],
  );

  const mergedConfig = useMemo<Partial<Config>>(
    () => ({
      responsive: true,
      displaylogo: false,
      displayModeBar: "hover",
      modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"],
      ...config,
    }),
    [config],
  );

  const handleClick = useMemo(() => {
    if (!onClick) {
      return undefined;
    }
    return (rawEvent: unknown) => {
      if (rawEvent && typeof rawEvent === "object" && "points" in rawEvent) {
        onClick(rawEvent as PlotMouseEvent);
      }
    };
  }, [onClick]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      className={`relative w-full ${className}`}
    >
      <Suspense fallback={<ChartSkeleton height={height} />}>
        <LazyPlotlyPlot
          data={data}
          layout={mergedLayout}
          config={mergedConfig}
          useResizeHandler
          style={{ width: "100%", height }}
          onClick={handleClick}
        />
      </Suspense>
      <div className="sr-only" data-testid="plotly-text-alternative">
        {textAlternative}
      </div>
    </div>
  );
}
