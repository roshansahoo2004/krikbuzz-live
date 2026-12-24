// Fixed selections inspired by the 2024 T20 World Cup. Position is the
// persistent ID and batting order. Never sort these lists by role or name.
type Team = "IND" | "AUS";
type Selection =
  | [name: string, role: "batter" | "wicketkeeper" | "bowler"]
  | [name: string, role: "all-rounder", inAttack?: boolean];

function squad(team: Team, players: Selection[]) {
  return players.map(([name, role, inAttack], index) => ({
    id: team + "-" + (index + 1),
    name,
    battingOrder: index + 1,
    role,
    wicketkeeper: role === "wicketkeeper",
    bowls: role === "bowler" || (role === "all-rounder" && !!inAttack),
  }));
}

export const squads = {
  IND: squad("IND", [
    ["Rohit Sharma", "batter"],
    ["Virat Kohli", "batter"],
    ["Rishabh Pant", "wicketkeeper"],
    ["Suryakumar Yadav", "batter"],
    ["Shivam Dube", "all-rounder"],
    ["Hardik Pandya", "all-rounder"],
    ["Ravindra Jadeja", "all-rounder", true],
    ["Axar Patel", "all-rounder", true],
    ["Kuldeep Yadav", "bowler"],
    ["Jasprit Bumrah", "bowler"],
    ["Arshdeep Singh", "bowler"],
  ]),
  AUS: squad("AUS", [
    ["David Warner", "batter"],
    ["Travis Head", "batter"],
    ["Mitchell Marsh", "all-rounder"],
    ["Glenn Maxwell", "all-rounder"],
    ["Marcus Stoinis", "all-rounder", true],
    ["Tim David", "batter"],
    ["Matthew Wade", "wicketkeeper"],
    ["Pat Cummins", "bowler"],
    ["Mitchell Starc", "bowler"],
    ["Adam Zampa", "bowler"],
    ["Josh Hazlewood", "bowler"],
  ]),
};

const byId = new Map([...squads.IND, ...squads.AUS].map((p) => [p.id, p]));
export const player = (id: string) => byId.get(id)?.name ?? id;
