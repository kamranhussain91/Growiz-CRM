"use client"

import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"

export type CashPoint = { month: string; income: number; expenses: number; net: number }
const revenue = { income: { label: "Revenue", color: "var(--chart-1)" }, expenses: { label: "Expenses", color: "var(--chart-2)" } } satisfies ChartConfig
const cashFlow = { net: { label: "Net cash flow", color: "var(--chart-1)" } } satisfies ChartConfig
const compact = new Intl.NumberFormat("en", { notation: "compact" })
const format = (value: number | string) => compact.format(Number(value))
const tooltip = <ChartTooltipContent formatter={(value) => `PKR ${Number(value).toLocaleString("en", { maximumFractionDigits: 2 })}`} />

export default function OverviewChart({ data, kind }: { data: CashPoint[]; kind: "revenue" | "cash" }) {
  if (kind === "revenue") return <ChartContainer config={revenue} className="h-[220px] w-full">
    <BarChart accessibilityLayer data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
      <CartesianGrid vertical={false} strokeDasharray="3 3" />
      <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={10} />
      <YAxis tickLine={false} axisLine={false} tickFormatter={format} />
      <ChartTooltip content={tooltip} />
      <Bar dataKey="income" fill="var(--color-income)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
      <Bar dataKey="expenses" fill="var(--color-expenses)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
    </BarChart>
  </ChartContainer>
  return <ChartContainer config={cashFlow} className="h-[220px] w-full">
    <LineChart accessibilityLayer data={data} margin={{ top: 12, right: 10, left: -18, bottom: 0 }}>
      <CartesianGrid vertical={false} strokeDasharray="3 3" />
      <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={10} />
      <YAxis tickLine={false} axisLine={false} tickFormatter={format} />
      <ChartTooltip content={tooltip} />
      <Line type="monotone" dataKey="net" stroke="var(--color-net)" strokeWidth={2.5} dot={{ r: 3, fill: "var(--color-net)" }} activeDot={{ r: 5 }} isAnimationActive={false} />
    </LineChart>
  </ChartContainer>
}
