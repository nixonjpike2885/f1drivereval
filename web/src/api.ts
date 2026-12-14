import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router'

// Mirrors of the API's Pydantic models (generated from pipeline/db.py tables). Every column may be null.
type N = number | null

export interface DriverSeason {
  season: number; driver_id: string; code: string; full_name: string; team_id: string; team_name: string; colour: string
  number: number; races: number; starts: number; wins: number; seconds: number; thirds: number; podiums: number; poles: number; front_rows: number; top10s: number
  dnfs: number; dnf_driver: number; dnf_mech: number; dnf_other: number
  quali_h2h_won: number; quali_h2h_total: number; race_h2h_won: number; race_h2h_total: number
  avg_quali: N; avg_grid: N; avg_finish: N; points: number; points_per_race: N; points_std: number
  win_rate: N; podium_rate: N; pole_rate: N; front_row_rate: N; top10_rate: N; positions_gained: N
  exp_quali: N; d_quali: N; exp_finish: N; d_finish: N; exp_points: N; d_points: N; d_points_per_race: N
  exp_podiums: N; d_podiums: N; exp_wins: N; d_wins: N; exp_poles: N; d_poles: N
  tm_quali_gap_pct: N; c_quali: N; c_results: N; c_teammate: N
  rating: N; low_confidence: boolean
}

export interface DriverRace {
  race_id: number; driver_id: string; season: number; round: number; race_name: string; team_id: string
  teammate_id: string | null; status: string; dnf_cause: 'none' | 'driver' | 'mechanical' | 'other'
  started: boolean; classified: boolean; counted: boolean
  quali_ahead: boolean | null; race_ahead: boolean | null; podium: boolean; win: boolean; pole: boolean
  pace_rank: N; quali_pos: N; grid: N; finish_pos: N; points: number; points_std: number
  exp_quali_pos: N; d_quali: N; exp_finish_pos: N; d_finish: N; exp_points: N; d_points: N
  p_podium: N; p_win: N; p_pole: N; tm_quali_gap_pct: N
}

export interface Team { team_id: string; name: string; colour: string; drivers: string[]; avg_pace_rank: N }

export interface TeamSummary { team_id: string; name: string; colour: string; first: number; last: number }
export interface TeamSeason { season: number; name: string; colour: string; avg_pace_rank: N; field: N }
export interface TeamHistory extends TeamSummary { seasons: TeamSeason[]; drivers: DriverSeason[] }

export interface TeammatePair {
  season: number; team_id: string; team_name: string; colour: string; driver_id: string; teammate_id: string
  races: number; quali_won: number; quali_total: number; race_won: number; race_total: number
  quali_gap_pct: N
}

export interface CarPace {
  race_id: number; team_id: string; season: number; round: number; race_name: string
  quali_gap_pct: N; pace_rank: N
}

/** A point on a rival curve: chance a rival is ahead, by how much faster their car was (adv_pct; < 0 = slower). */
export interface RivalCurve { season: number; adv_pct: number; p_quali_ahead: N; p_finish_ahead: N; fit_seasons: string }

export interface ExpectedByRank {
  pace_rank: number; exp_quali_pos: N; exp_finish_pos: N; exp_points: N; p_podium: N; p_win: N; p_pole: N
}

export interface Expectations { curve: RivalCurve[]; by_rank: ExpectedByRank[] }

/** Fetch JSON; while a new URL loads, the previous data stays (pages dim it instead of flashing). */
export function useApi<T>(url: string | null) {
  const [state, setState] = useState<{ url?: string; data?: T; error?: string }>({})
  useEffect(() => {
    if (!url) return
    let live = true
    fetch(url)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `${r.status} ${r.statusText}`)
        return body as T
      })
      .then((data) => live && setState({ url, data }))
      .catch((e: Error) => live && setState({ url, error: e.message }))
    return () => {
      live = false
    }
  }, [url])
  return { data: state.data, error: state.url === url ? state.error : undefined, loading: !!url && state.url !== url }
}

export interface SeasonContext { year: number; seasons: number[] }
export const useSeason = () => useOutletContext<SeasonContext>()

export const fmt = (v: N | undefined, digits = 1) => (v == null ? '–' : v.toFixed(digits))
export const pct = (v: N | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`)
export const signed = (v: N | undefined, digits = 1) =>
  v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}`
