import assert from "node:assert/strict";
import {
  formatFeedingDetailLine,
  formatFeedingScheduleLabel,
  parseGingrReservationFeedingProfile
} from "../lib/ops-command-center/gingr-reservation-feeding";

const webhookStyle = {
  feeding_method: "Feed alone",
  feeding_type: "Owner Food",
  feeding_notes: "2 CUP AM/PM",
  feeding_time: "AM,PM",
  feeding_amount: "2,2",
  number_of_feedings: "2",
  breakfast: "1",
  dinner: "1",
  food_type: "Kibble",
  amount_of_food: "2",
  feeding_unit: "Cups",
  special_feeding_instructions: "Slow feeder bowl",
  supplements: "yes",
  supplement_instructions: "Fish oil AM"
};

const profile = parseGingrReservationFeedingProfile(webhookStyle);
assert.ok(profile);
assert.equal(profile!.feedingType, "Owner Food");
assert.equal(profile!.feedingInstructions, "2 CUP AM/PM");
assert.equal(profile!.numberOfFeedings, 2);
assert.equal(profile!.breakfast, true);
assert.equal(profile!.dinner, true);
assert.equal(profile!.feedingUnit, "Cups");
assert.match(formatFeedingScheduleLabel(profile!), /Breakfast/);
assert.match(formatFeedingDetailLine(profile!), /2 CUP AM\/PM/);
assert.ok(profile!.sourceKeys.includes("feeding_type"));

const nested = {
  warnings: { feeding: "ignored if flat exists" },
  feeding_type: "House Food",
  feeding_schedule: "Twice Daily",
  feeding_instructions: "1 cup each meal"
};
const nestedProfile = parseGingrReservationFeedingProfile(nested);
assert.equal(nestedProfile?.feedingSchedule, "Twice Daily");

console.log("test-gingr-reservation-feeding: ok");