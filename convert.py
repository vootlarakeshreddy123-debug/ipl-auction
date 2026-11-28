
import json
from pathlib import Path

INPUT_FILE = Path("ipl-2025-players-import-ready.json")
OUTPUT_FILE = Path("ipl-2025-players-verified.json")
REQUIRED_FIELDS = [
    "playerId",
    "sourceId",
    "name",
    "role",
    "battingStyle",
    "bowlingStyle",
    "nationality",
    "playerType",
    "team",
    "teamCode",
    "basePrice",
    "basePriceUnit",
    "basePriceType",
    "auctionStatus",
    "imageUrl",
    "country",
    "is_overseas",
    "base_price_lakh",
    "base_price_inr",
    "base_price_type",
    "base_price_note",
    "role_source",
]

VALID_ROLES = {
    "Batter",
    "Bowler",
    "All-Rounder",
    "Wicketkeeper-Batter",
}

def main():
    if not INPUT_FILE.exists():
        print("ERROR: Input JSON file not found!")
        print(f"Expected: {INPUT_FILE}")
        return

    try:
        with INPUT_FILE.open("r", encoding="utf-8-sig") as file:
            players = json.load(file)
    except json.JSONDecodeError as error:
        print("ERROR: Invalid JSON format.")
        print(error)
        return

    if not isinstance(players, list):
        print("ERROR: JSON must contain an array of players.")
        return

    errors = []
    player_ids = set()

    for index, player in enumerate(players, start=1):
        if not isinstance(player, dict):
            errors.append(f"Record {index}: Not a JSON object.")
            continue

        for field in REQUIRED_FIELDS:
            if field not in player:
                errors.append(f"Record {index}: Missing field '{field}'.")

        player_id = player.get("playerId")
        if player_id:
            if player_id in player_ids:
                errors.append(f"Record {index}: Duplicate ID {player_id}.")
            player_ids.add(player_id)

        if not player.get("name"):
            errors.append(f"Record {index}: Missing player name.")

        if player.get("role") not in VALID_ROLES:
            errors.append(f"Record {index}: Invalid or missing role.")

        price = player.get("base_price_lakh")
        if not isinstance(price, int) or isinstance(price, bool) or price <= 0:
            errors.append(f"Record {index}: Invalid base_price_lakh.")

        if not isinstance(player.get("is_overseas"), bool):
            errors.append(f"Record {index}: Invalid is_overseas value.")

        if not player.get("teamCode"):
            errors.append(f"Record {index}: Missing teamCode.")

    if errors:
        print("\nVALIDATION FAILED")
        print(f"Total errors: {len(errors)}")
        for error in errors[:50]:
            print("-", error)
        if len(errors) > 50:
            print(f"...and {len(errors) - 50} more errors.")
        return

    with OUTPUT_FILE.open("w", encoding="utf-8") as file:
        json.dump(players, file, indent=2, ensure_ascii=False)

    print("\nSUCCESS!")
    print("Total players:", len(players))
    print("Unique player IDs:", len(player_ids))
    print("Required fields verified:", len(REQUIRED_FIELDS))
    print("Output:", OUTPUT_FILE)


if __name__ == "__main__":
    main()
