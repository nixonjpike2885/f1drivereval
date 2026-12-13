import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'

import { type DriverSeason, type SeasonContext, type TeamSummary, useApi } from './api'
import About from './pages/About'
import Chart from './pages/Chart'
import Compare from './pages/Compare'
import Driver from './pages/Driver'
import Leaderboard from './pages/Leaderboard'
import Overview from './pages/Overview'
import RatingBuilder from './pages/RatingBuilder'
import Team from './pages/Team'
import Teammates from './pages/Teammates'
import './styles.css'

/** Type a driver or team name; picking a suggestion opens their page (a driver's latest season). */
function Search() {
  const drivers = useApi<DriverSeason[]>('/api/driver-seasons')
  const teams = useApi<TeamSummary[]>('/api/teams')
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const targets = new Map<string, string>()
  for (const d of drivers.data ?? []) targets.set(d.full_name, `/driver/${d.driver_id}/${d.season}`)  // rows run oldest first
  for (const t of teams.data ?? []) targets.set(`${t.name} (team)`, `/team/${t.team_id}`)
  const pick = (value: string) => {
    const to = targets.get(value)
    setText(to ? '' : value)
    if (to) navigate(to)
  }
  return (
    <>
      <input className="search" type="search" placeholder="Driver or team…" aria-label="Find a driver or team"
        list="search-targets" value={text} onChange={(e) => pick(e.target.value)} />
      <datalist id="search-targets">
        {[...targets.keys()].sort().map((k) => <option key={k} value={k} />)}
      </datalist>
    </>
  )
}

function Layout() {
  const seasons = useApi<number[]>('/api/seasons')
  const params = useParams()
  const [search] = useSearchParams()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const year = Number(params.year ?? search.get('year')) || seasons.data?.[0]
  // swap the year inside the URL (/season/2026/chart, /driver/ver/2026) or set ?year= on the other pages
  const pick = (y: string) => navigate(params.year ? pathname.replace(`/${params.year}`, `/${y}`) : `${pathname}?year=${y}`)

  return (
    <>
      <header>
        <Link to="/" className="brand" aria-label="F1 Driver Evaluation, home">
          <svg className="brand-mark" viewBox="0 0 30 16" aria-hidden="true">
            <path d="M8 0h7L7 16H0zM19 0h5l-8 16h-5zM28 0h2l-8 16h-2z" />
          </svg>
          <span><span className="brand-f1">F1</span> Driver Evaluation</span>
        </Link>
        <nav>
          <NavLink to={`/?year=${year ?? ''}`} end>Overview</NavLink>
          <NavLink to={`/season/${year}/chart`}>Over/under</NavLink>
          <NavLink to={`/season/${year}/teammates`}>Teammates</NavLink>
          <NavLink to={`/season/${year}/rating`}>Rating builder</NavLink>
          <NavLink to="/leaderboard">All-time</NavLink>
          <NavLink to="/compare">Compare</NavLink>
          <NavLink to={`/about?year=${year ?? ''}`}>Methodology</NavLink>
        </nav>
        <Search />
        <label>
          Season{' '}
          <select value={year ?? ''} onChange={(e) => pick(e.target.value)} disabled={!seasons.data?.length}>
            {seasons.data?.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </header>
      <main>
        {seasons.error ? (
          <p className="error">API not reachable ({seasons.error}). Start it: uv run uvicorn api.main:app --reload</p>
        ) : seasons.data && !seasons.data.length ? (
          <p>No data yet. Run uv run python -m pipeline.ingest --season 2026, then uv run python -m pipeline.compute.</p>
        ) : year ? (
          <Outlet context={{ year, seasons: seasons.data ?? [] } satisfies SeasonContext} />
        ) : (
          <p className="sub">Loading…</p>
        )}
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="season/:year/chart" element={<Chart />} />
          <Route path="season/:year/teammates" element={<Teammates />} />
          <Route path="season/:year/rating" element={<RatingBuilder />} />
          <Route path="driver/:id/:year" element={<Driver />} />
          <Route path="leaderboard" element={<Leaderboard />} />
          <Route path="team/:id" element={<Team />} />
          <Route path="compare" element={<Compare />} />
          <Route path="about" element={<About />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
