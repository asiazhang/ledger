use chrono::NaiveDate;

use crate::cost::*;

fn d(y: i32, m: u32, day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, day).unwrap()
}

#[test]
fn month_year_and_leap_boundaries() {
    let leap = calculate(3_000, d(2024, 2, 28), d(2024, 3, 1), None).unwrap();
    assert_eq!(leap.days, 3);
    let non_leap = calculate(3_000, d(2023, 2, 28), d(2023, 3, 1), None).unwrap();
    assert_eq!(non_leap.days, 2);
    let cross_year = calculate(366_000, d(2025, 12, 31), d(2026, 1, 1), None).unwrap();
    assert_eq!(cross_year.days, 2);
}

#[test]
fn residual_equal_to_cost_is_zero() {
    let r = calculate(10_000, d(2026, 1, 1), d(2026, 1, 6), Some(10_000)).unwrap();
    assert_eq!(r.numerator_cents, 0);
    assert_eq!(r.per_day_cents, 0.0);
}

#[test]
fn negative_cost_clamps_to_zero() {
    let r = calculate(-5_000, d(2026, 1, 1), d(2026, 1, 6), None).unwrap();
    assert_eq!(r.numerator_cents, 0);
    assert_eq!(r.per_day_cents, 0.0);
}
