import { simulationRecipes, type SimulationRecipe } from '@/lib/simulation-recipes';

export function SimulationRecipes({ onSelect }: { onSelect: (recipe: SimulationRecipe) => void }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-semibold">Start from a recipe</h2>
      <p className="mb-4 mt-1 text-xs text-muted-foreground">
        Choose a fault to prefill its settings. Recipes keep your request and turn off forwarding.
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <select aria-label="Choose a simulation recipe" defaultValue=""
          onChange={event => {
            const recipe = simulationRecipes.find(item => item.id === event.target.value);
            if (recipe) onSelect(recipe);
            event.currentTarget.value = '';
          }}
          className="min-w-0 rounded-md border border-border bg-background px-3 py-2.5 text-xs sm:col-span-2 lg:col-span-1">
          <option value="">Choose a recipe…</option>
          {simulationRecipes.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.label}</option>)}
        </select>
        {simulationRecipes.slice(0, 2).map(recipe => (
          <button key={recipe.id} type="button" onClick={() => onSelect(recipe)}
            className="rounded-md border border-border bg-background px-3 py-2 text-left text-xs hover:border-primary/50 hover:bg-secondary">
            <span className="font-semibold">{recipe.label}</span>
            <span className="mt-1 block text-muted-foreground">{recipe.description}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
