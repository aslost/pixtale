"use client"

import { type Ref, useMemo } from "react"
import { type Positioner, useScroller } from "masonic"
import { useLocale } from "next-intl"

import { parseTime } from "@/lib/date"
import { type PhotoVo } from "@/server/entity/vo/photo"

// 照片索引从 0 开始，可见区域的最小索引超过此值才显示月份。
const SHOW_AFTER_INDEX = 0

// 为各列表的可见月份提供统一的顶部栏位置，内容为空时隐藏。
export function PhotoMonthTarget({ ref }: { ref: Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      className="mr-1 hidden h-8 items-center rounded-lg bg-muted px-3 text-sm font-medium whitespace-nowrap tabular-nums empty:hidden md:flex"
    />
  )
}

interface PhotoMonthRangeProps {
  photos: PhotoVo[]
  positioner: Positioner
  height: number
}

// 只统计与视口相交的卡片，排除瀑布流在上下两端预渲染的照片。
function visibleDates(photos: PhotoVo[], positioner: Positioner, top: number, height: number) {
  let firstVisibleIndex = Infinity
  let newest = -Infinity
  let oldest = Infinity
  const bottom = top + height

  positioner.range(top, bottom, (index) => {
    const item = positioner.get(index)
    if (!item || item.top >= bottom || item.top + item.height <= top) return
    firstVisibleIndex = Math.min(firstVisibleIndex, index)
    if (firstVisibleIndex <= SHOW_AFTER_INDEX) return

    const takenTime = photos[index]?.takenTime
    const date = takenTime && parseTime(takenTime)
    if (!date) return

    newest = Math.max(newest, date.getTime())
    oldest = Math.min(oldest, date.getTime())
  })

  if (firstVisibleIndex <= SHOW_AFTER_INDEX || newest < oldest) return null
  return { newest: new Date(newest), oldest: new Date(oldest) }
}

// 按拍摄时间从新到旧显示本地月份，同月合并，跨年时保留两端年份。
export function PhotoMonthRange({ photos, positioner, height }: PhotoMonthRangeProps) {
  const locale = useLocale()
  // 顶部栏固定在列表上方，滚动距离正好对应栏下第一行在列表中的位置。
  const { scrollTop } = useScroller()
  // 滚动时复用格式化器，中文按年月显示，英文使用月份缩写。
  const formats = useMemo(() => ({
    yearMonth: new Intl.DateTimeFormat(locale, { year: "numeric", month: "short" }),
    month: new Intl.DateTimeFormat(locale, { month: "short" }),
  }), [locale])
  const dates = visibleDates(photos, positioner, scrollTop, height)
  if (!dates) return null

  const { newest, oldest } = dates
  const sameYear = newest.getFullYear() === oldest.getFullYear()
  const start = formats.yearMonth.format(newest)
  if (sameYear && newest.getMonth() === oldest.getMonth()) return start

  const end = sameYear ? formats.month.format(oldest) : formats.yearMonth.format(oldest)
  return `${start} - ${end}`
}
