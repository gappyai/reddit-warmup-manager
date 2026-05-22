import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/lemma/ui/button";

type ThemeMode = "light" | "dark";

function initialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const stored = window.localStorage.getItem("lemma-theme");
  if (stored === "light" || stored === "dark") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeToggle({ sidebar = false }: { sidebar?: boolean }) {
  const [theme, setTheme] = React.useState<ThemeMode>(() => initialTheme());
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("lemma-theme", theme);
  }, [theme]);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Button variant="outline" className={sidebar ? "w-full justify-start" : undefined} onClick={() => setTheme(next)}>
      {theme === "dark" ? <Sun data-icon="inline-start" /> : <Moon data-icon="inline-start" />}
      {sidebar ? `Switch to ${next}` : theme}
    </Button>
  );
}
