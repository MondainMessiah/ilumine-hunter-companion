
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path("tibiawiki.db")
OUTPUT_PATH = Path("data/creatures.json")

ELEMENTS = [
    "physical",
    "earth",
    "fire",
    "energy",
    "ice",
    "death",
    "holy",
]

TEST_CREATURES = ["Biting Book", "Converter", "Spitter"]


def main():
    if not DB_PATH.exists():
        raise FileNotFoundError("tibiawiki.db was not generated.")

    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row

    tables = {
        row["name"]
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        )
    }

    if "creature" not in tables:
        raise RuntimeError("The generated database has no creature table.")

    columns = {
        row["name"]
        for row in connection.execute("PRAGMA table_info(creature)")
    }

    required = {"name", "article_id"}
    missing = required - columns

    if missing:
        raise RuntimeError(
            "Creature table is missing required columns: "
            + ", ".join(sorted(missing))
        )

    modifier_columns = [
        f"modifier_{element}"
        for element in ELEMENTS
        if f"modifier_{element}" in columns
    ]

    if not modifier_columns:
        raise RuntimeError(
            "No elemental modifier columns were found. "
            "Check the installed TibiaWikiSQL schema."
        )

    selected = ["article_id", "name", "title"]
    selected = [column for column in selected if column in columns]
    selected.extend(modifier_columns)

    sql = (
        "SELECT "
        + ", ".join(f'"{column}"' for column in selected)
        + ' FROM creature ORDER BY name COLLATE NOCASE'
    )

    rows = connection.execute(sql).fetchall()
    creatures = []

    for row in rows:
        name = row["name"]
        if not name:
            continue

        modifiers = {}

        for element in ELEMENTS:
            column = f"modifier_{element}"

            if column in columns:
                modifiers[element] = row[column]

        creatures.append({
            "article_id": row["article_id"],
            "name": name,
            "title": row["title"] if "title" in columns else name,
            "modifiers": modifiers,
            "immunities": [
                element
                for element, value in modifiers.items()
                if value == 0
            ],
        })

    connection.close()

    if not creatures:
        raise RuntimeError("No creature records were exported.")

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    output = {
        "source": "TibiaWiki via TibiaWikiSQL",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "element_note": "0 = immune; 100 = normal damage; above 100 = weak; below 100 = resistant.",
        "creature_count": len(creatures),
        "creatures": creatures,
    }

    OUTPUT_PATH.write_text(
        json.dumps(output, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    print(f"Exported {len(creatures)} creatures.")
    print(f"Element modifiers: {', '.join(modifier_columns)}")
    print(f"Saved to {OUTPUT_PATH}")

    by_name = {
        creature["name"].casefold(): creature
        for creature in creatures
    }

    print("\nTEST CREATURES")

    for test_name in TEST_CREATURES:
        creature = by_name.get(test_name.casefold())

        if creature:
            print(
                f"{test_name}: "
                f"{json.dumps(creature['modifiers'], sort_keys=True)}"
            )
        else:
            print(f"{test_name}: NOT FOUND")

    print(
        "\nCheck the three test records against their published "
        "TibiaWiki values before using this data in the app."
    )


if __name__ == "__main__":
    main()
