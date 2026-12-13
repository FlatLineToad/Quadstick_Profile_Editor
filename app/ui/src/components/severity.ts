// How a finding's severity shows wherever it is marked (the review, the CSV sheet): an icon each, so that it is never told by
// colour alone, and the colour of its text.
import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import type { Severity } from '@/api/generated/Severity'

export const SEVERITY_ICON = { serious: CircleAlert, warning: TriangleAlert, note: Info } as const
export const SEVERITY_TONE = { serious: 'text-error-text', warning: 'text-pending-text', note: 'text-muted-foreground' } as const

/** From the most to the least serious, as the core orders them. */
const RANK: Record<Severity, number> = { serious: 0, warning: 1, note: 2 }

/** The more serious of two severities. */
export const worse = (a: Severity, b: Severity): Severity => (RANK[a] <= RANK[b] ? a : b)
