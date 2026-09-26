// This week's board, by upvotes, with one clip highlighted.
//
// Embedded on the clip page rather than shown as a dialog. Someone who
// arrived from a shared link needs to see what the ranking *is* before
// "upvote to move it up" means anything — a table showing the clip sitting at
// #4 with 3 upvotes explains the stakes in a way a sentence cannot.
//
// It is also honest in a way a promise is not: the numbers are the real
// board. If the clip is last with zero votes, that is what it shows.
import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Sparkles, Trophy, Triangle } from 'lucide-react'
import { GameplayService } from '../services/gameplayApi.js'
import { formatCompactNumber } from '../utils/format.js'
import { SPONSOR_NOTE } from '../config.js'

/**
 * @param {object} props
 * @param {string} [props.highlightId]  clip to mark as "this one"
 * @param {'this-week'|'all-time'} [props.sort]
 * @param {number} [props.limit]
 * @param {boolean} [props.showSponsorCut]  name the top-10 reward and mark the line
 * @param {boolean} [props.showLink]  the "Full board" link; off where a sibling already has one
 */
export default function RankingsTable({
  highlightId,
  sort = 'this-week',
  limit = 8,
  showSponsorCut = false,
  showLink = true,
}) {
  const [rows, setRows] = useState(null)

  useEffect(() => {
    let active = true
    GameplayService.fetch(sort)
      .then((gameplays) => active && setRows(gameplays))
      .catch(() => active && setRows([]))
    return () => {
      active = false
    }
  }, [sort])

  if (!rows) {
    return (
      <section className="gts-ranks" aria-label="This week's ranking">
        <p className="gts-ranks-loading">Loading the board…</p>
      </section>
    )
  }
  if (!rows.length) return null

  // Always include the highlighted clip, even when it sits below the cut, so
  // a creator sharing a low-ranked clip still sees where it stands.
  const shown = limit && Number.isFinite(limit) ? rows.slice(0, limit) : rows
  const highlighted = rows.find((row) => row.id === highlightId)
  const highlightBelowCut = highlighted && !shown.some((row) => row.id === highlightId)

  const Row = ({ row }) => {
    const isThis = row.id === highlightId
    return (
      <li className={`gts-rank-row ${isThis ? 'is-this' : ''}`}>
        <span className={`gts-rank-pos ${row.position <= 3 ? 'is-top' : ''}`}>#{row.position}</span>
        <span className="gts-rank-title">
          {isThis ? (
            <strong>{row.title}</strong>
          ) : (
            <Link to={`/play/${encodeURIComponent(row.id)}`}>{row.title}</Link>
          )}
          <small>{row.creator?.displayName || 'anonymous'}</small>
        </span>
        <span className="gts-rank-votes">
          <Triangle aria-hidden="true" fill={isThis ? 'currentColor' : 'none'} />
          {formatCompactNumber(row.upvoteCount)}
        </span>
      </li>
    )
  }

  return (
    <section className="gts-ranks" aria-label="Ranking by upvotes">
      <header className="gts-ranks-head">
        <h2>
          <Trophy aria-hidden="true" />
          {sort === 'this-week' ? 'This week' : 'All time'} · ranked by upvotes
        </h2>
        {showLink && (
          <Link to={sort === 'this-week' ? '/this-week' : '/all-time'}>Full board →</Link>
        )}
      </header>

      {showSponsorCut && (
        <p className="gts-ranks-note">
          <Sparkles aria-hidden="true" />
          {SPONSOR_NOTE}
        </p>
      )}

      <ol className="gts-rank-list">
        {shown.map((row) => (
          <Fragment key={row.id}>
            <Row row={row} />
            {showSponsorCut && row.position === 10 && (
              <li className="gts-ranks-cut" aria-hidden="true">
                <span>sponsorship line</span>
              </li>
            )}
          </Fragment>
        ))}
        {highlightBelowCut && (
          <>
            <li className="gts-rank-gap" aria-hidden="true">
              <span>⋯</span>
            </li>
            <Row row={highlighted} />
          </>
        )}
      </ol>
    </section>
  )
}
