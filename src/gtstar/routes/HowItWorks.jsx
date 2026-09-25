// Ported verbatim (minus types) from outlaunch/web/app/routes/how-it-works.tsx.
import { Flame, Play, Trophy, Users } from 'lucide-react'

const steps = [
  {
    title: 'Post your best play',
    copy: 'Share a gameplay link in seconds. No editing or big following required.',
    icon: Play,
  },
  {
    title: 'Get in front of gamers',
    copy: 'Your clip joins a live feed where players are already looking for something great to watch.',
    icon: Users,
  },
  {
    title: 'Let the community pick',
    copy: 'Real reactions and upvotes help standout plays rise above the scroll.',
    icon: Flame,
  },
  {
    title: 'Turn a play into a wave',
    copy: "Climb this week's and all-time rankings, reach more players, and bring new fans to your channel.",
    icon: Trophy,
  },
]

export default function HowItWorks() {
  return (
    <main className="how-it-works page-width">
      <ol className="how-it-works-timeline">
        {steps.map(({ title, copy, icon: Icon }) => (
          <li key={title}>
            <span className="timeline-stepper">
              <Icon aria-hidden="true" />
            </span>
            <div className="how-it-works-step">
              <h2>{title}</h2>
              <p>{copy}</p>
            </div>
          </li>
        ))}
      </ol>
    </main>
  )
}
