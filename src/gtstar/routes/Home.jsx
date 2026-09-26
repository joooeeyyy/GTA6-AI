// GTstar's landing page, ported from outlaunch/web/app/routes/home.tsx.
//
// The one structural change: GTstar is a server-rendered React Router app and
// loaded this data in a route `loader`. This app is a client-only SPA on
// Vercel, so the same three queries run in an effect and the page renders a
// skeleton first. Sort still lives in the path and filters in the query, so
// every view stays linkable exactly as before.
import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Trophy } from 'lucide-react'
import { GameplayFeed, SideList } from '../components/GameplayFeed.jsx'
import GameplaySubmission from '../components/GameplaySubmission.jsx'
import { GameplayService } from '../services/gameplayApi.js'
import { gameCategories, gameplayCategories } from '../domain/gameplay.js'
import { defaultSort, sortFromPath } from '../components/SiteHeader.jsx'
import { HeroPill, HeroProofBody } from '../components/HeroProof.jsx'
import FeaturedChannels from '../components/FeaturedChannels.jsx'
import RankingsTable from '../components/RankingsTable.jsx'

export default function Home() {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [refreshKey, setRefreshKey] = useState(0)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  const sort = sortFromPath(location.pathname)
  const rawCategory = searchParams.get('category')
  const rawType = searchParams.get('type')
  const gameCategory = gameCategories.includes(rawCategory) ? rawCategory : ''
  const contentCategory = gameplayCategories.includes(rawType) ? rawType : ''
  const creatorFilter = searchParams.get('creator')?.toLowerCase() ?? ''
  const liveFilter = searchParams.get('live') === 'true'

  useEffect(() => {
    let active = true
    setError('')
    Promise.all([
      GameplayService.fetchPage(sort, undefined, 20, gameCategory || undefined, contentCategory || undefined),
      GameplayService.fetch('recent'),
      GameplayService.fetch('live'),
    ])
      .then(([feedPage, recent, live]) => {
        if (!active) return
        setData({
          ranked: feedPage.gameplays.map((gameplay, index) => ({ ...gameplay, position: index + 1 })),
          nextCursor: feedPage.nextCursor,
          recent,
          live,
        })
      })
      .catch(() => {
        if (active) setError('Could not load gameplays. Refresh to try again.')
      })
    return () => {
      active = false
    }
  }, [sort, gameCategory, contentCategory, refreshKey])

  // Switching board keeps the active filters; from the original.
  const pathFor = (nextSort, nextGameCategory = gameCategory, nextContentCategory = contentCategory) => {
    const params = new URLSearchParams()
    if (nextGameCategory) params.set('category', nextGameCategory)
    if (nextContentCategory) params.set('type', nextContentCategory)
    if (creatorFilter) params.set('creator', creatorFilter)
    if (liveFilter) params.set('live', 'true')
    const query = params.toString()
    const nextPath = nextSort === defaultSort() ? '/' : `/${nextSort}`
    return `${nextPath}${query ? `?${query}` : ''}`
  }

  const source = liveFilter ? (data?.live ?? []) : creatorFilter ? (data?.recent ?? []) : (data?.ranked ?? [])
  const gameplays = source.filter(
    (gameplay) =>
      (!creatorFilter || gameplay.creator.username.toLowerCase() === creatorFilter) &&
      (!liveFilter || gameplay.isLive),
  )
  const openGameplay = (gameplay) => navigate(`/play/${encodeURIComponent(gameplay.id)}`)


  return (
    <div className="site-shell">
      <main>
        <section className="hero page-width" id="submit">
          <HeroPill />
          <div className="feed-tabs mobile-ranking-tabs" aria-label="Ranking period">
            <button
              className={`button-3d button-3d-small ${sort === 'this-week' ? 'active' : ''}`}
              type="button"
              onClick={() => navigate(pathFor('this-week'))}
            >
              <CalendarDays aria-hidden="true" />
              This week
            </button>
            <button
              className={`button-3d button-3d-small ${sort === 'all-time' ? 'active' : ''}`}
              type="button"
              onClick={() => navigate(pathFor('all-time'))}
            >
              <Trophy aria-hidden="true" />
              All time
            </button>
          </div>
          <h1 className="discovery-heading">
            Your best play deserves an <em>audience</em>.
          </h1>
          <p className="discovery-copy">Post a clip. Get upvoted. Climb the board.</p>
          <GameplaySubmission onCreated={() => setRefreshKey((value) => value + 1)} />
          <HeroProofBody />
        </section>

        <section className="page-width discover-layout" id="discover">
          <div>
            {error ? (
              <p className="empty-state" role="alert">
                {error}
              </p>
            ) : data ? (
              <GameplayFeed
                key={`${refreshKey}-${sort}-${gameCategory}-${contentCategory}`}
                initial={gameplays}
                nextCursor={creatorFilter || liveFilter ? null : data.nextCursor}
                sort={sort}
                gameCategory={gameCategory}
                contentCategory={contentCategory}
                onFiltersChange={(nextGame, nextContent) =>
                  navigate(pathFor(sort, nextGame, nextContent), { replace: true })
                }
                onOpen={openGameplay}
                onComments={(gameplay) => navigate(`/play/${encodeURIComponent(gameplay.id)}?comments=1`)}
                fullBoardPath={sort === 'this-week' ? '/this-week' : '/all-time'}
                // The live rail is always empty here (clips are uploads, never
                // streams), so the mobile slot it was built for shows the
                // featured channels instead of nothing.
                mobileLive={<FeaturedChannels limit={4} />}
              />
            ) : (
              <p className="empty-state">Loading gameplays…</p>
            )}
          </div>
          <div className="discover-sidebar">
            {/* Pinned to all-time, not the page's sort.
                *
                * "This week" only counts clips from the last seven days, and
                * most of the board is older than that — so following the sort
                * here left the rail showing two rows while six clips existed.
                * The rail is meant to be the whole standing, so it lists every
                * clip and says "All time" to match.
                *
                * The board card below still follows the tabs, so This week /
                * All time keep working where a reader expects them to. */}
            <RankingsTable
              sort="all-time"
              limit={Infinity}
              showSponsorCut
              // The board card below carries "View full board", so a second
              // link to the same place in the same viewport is noise.
              showLink={false}
            />
            <FeaturedChannels limit={6} />
            {data?.recent?.length ? (
              <SideList title="Recently posted" items={data.recent} sort="recent" onOpen={openGameplay} />
            ) : null}
          </div>
        </section>
      </main>
    </div>
  )
}
