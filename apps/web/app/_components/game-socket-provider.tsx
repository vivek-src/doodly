"use client";

import { createContext, useContext, type ReactNode } from "react";
import {
  useGameSocket,
  type UseGameSocketResult,
} from "../_hooks/useGameSocket";

const GameSocketContext = createContext<UseGameSocketResult | null>(null);

export function GameSocketProvider({ children }: { children: ReactNode }) {
  const value = useGameSocket({ autoConnect: false });

  return (
    <GameSocketContext.Provider value={value}>
      {children}
    </GameSocketContext.Provider>
  );
}

export function useGameSocketContext(): UseGameSocketResult {
  const value = useContext(GameSocketContext);

  if (!value) {
    throw new Error(
      "useGameSocketContext must be used within a GameSocketProvider.",
    );
  }

  return value;
}
