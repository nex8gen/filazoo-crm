import { useId } from "react";

type SparklineProps = {
  points: readonly (number | null)[];
  previousPoints?: readonly (number | null)[];
  className?: string;
  label?: string;
};

type Coordinate = { x: number; y: number };

export function Sparkline({ points, previousPoints = [], className, label }: SparklineProps) {
  const id = useId();
  const strokeId = `${id}-stroke`;
  const fillId = `${id}-fill`;
  const values = [...points, ...previousPoints].filter((point): point is number => point !== null && Number.isFinite(point));
  if (!values.length) return null;

  const minimum = Math.min(0, ...values);
  const maximum = Math.max(1, ...values);
  const length = Math.max(points.length, previousPoints.length);
  const yAt = (value: number) => 25 - (value - minimum) / (maximum - minimum) * 22;
  const baseline = minimum < 0 ? yAt(0) : 28;

  function paths(series: SparklineProps["points"]) {
    const segments: Coordinate[][] = [];
    let segment: Coordinate[] | undefined;
    for (const [index, value] of series.entries()) {
      if (value === null || !Number.isFinite(value)) {
        segment = undefined;
        continue;
      }
      if (!segment) {
        segment = [];
        segments.push(segment);
      }
      segment.push({ x: length > 1 ? index / (length - 1) * 78 + 1 : 40, y: yAt(value) });
    }

    const dots: Coordinate[] = [];
    const strokes: string[] = [];
    const fills: string[] = [];
    for (const segment of segments) {
      const first = segment[0];
      if (segment.length === 1) {
        dots.push(first);
        continue;
      }
      let stroke = `M${first.x.toFixed(2)},${first.y.toFixed(2)}`;
      for (let index = 1; index < segment.length; index++) {
        const point = segment[index];
        const prior = segment[index - 1];
        const middleX = ((prior.x + point.x) / 2).toFixed(2);
        stroke += ` C${middleX},${prior.y.toFixed(2)} ${middleX},${point.y.toFixed(2)} ${point.x.toFixed(2)},${point.y.toFixed(2)}`;
      }
      strokes.push(stroke);
      fills.push(`${stroke} L${segment[segment.length - 1].x.toFixed(2)},${baseline.toFixed(2)} L${first.x.toFixed(2)},${baseline.toFixed(2)} Z`);
    }

    return { dots, stroke: strokes.join(" "), fill: fills.join(" ") };
  }

  const current = paths(points);
  const previous = paths(previousPoints);

  return <svg role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false" viewBox="0 0 80 28" overflow="visible" className={className} fill="none">
    <defs>
      <linearGradient id={strokeId} gradientUnits="userSpaceOnUse" x1="1" x2="79" y1="0" y2="0">
        <stop stopColor="#fa937c" /><stop offset=".43" stopColor="#e65596" /><stop offset="1" stopColor="#5886de" />
      </linearGradient>
      <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
        <stop stopColor="#efa6ca" stopOpacity=".35" /><stop offset="1" stopColor="#9cbfff" stopOpacity=".02" />
      </linearGradient>
    </defs>
    {current.fill ? <path d={current.fill} fill={`url(#${fillId})`} /> : null}
    {previous.stroke ? <path d={previous.stroke} stroke="#958ca9" strokeWidth="1.1" strokeDasharray="2 2" /> : null}
    {previous.dots.map(dot => <circle key={dot.x} cx={dot.x} cy={dot.y} r="1.5" fill="#958ca9" />)}
    {current.stroke ? <path d={current.stroke} stroke={`url(#${strokeId})`} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /> : null}
    {current.dots.map(dot => <circle key={dot.x} cx={dot.x} cy={dot.y} r="1.75" fill={`url(#${strokeId})`} />)}
  </svg>;
}
