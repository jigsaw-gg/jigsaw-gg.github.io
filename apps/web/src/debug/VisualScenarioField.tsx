import { useState } from 'react'

import {
  VISUAL_SCENARIOS,
  readVisualScenario,
  writeVisualScenario,
} from './visualScenario.ts'

export function VisualScenarioField() {
  const [scenario, setScenario] = useState(() => readVisualScenario())
  return (
    <label className="field">
      <span>Visual scenario</span>
      <select
        value={scenario}
        onChange={(event) => {
          writeVisualScenario(Number(event.target.value))
          setScenario(readVisualScenario())
        }}
      >
        {VISUAL_SCENARIOS.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
      <p className="field__hint">
        After you join and move the pointer, the server waits 3 seconds, then
        runs this as another player.
      </p>
    </label>
  )
}
