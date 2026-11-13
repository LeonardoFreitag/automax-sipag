import { useEffect, useState } from 'react';
import { EngineState, getEngineState, subscribeEngineState } from './engineStore';

export function useEngineState(): EngineState {
  const [s, setS] = useState<EngineState>(getEngineState());
  useEffect(() => subscribeEngineState(setS), []);
  return s;
}
