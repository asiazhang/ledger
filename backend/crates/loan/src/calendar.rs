use chrono::{Datelike, NaiveDate};

pub fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

pub fn due_date_for_offset(
    first_repayment_date: NaiveDate,
    repayment_day: u32,
    offset: i64,
) -> NaiveDate {
    let total_months = first_repayment_date.year() as i64 * 12
        + (first_repayment_date.month() as i64 - 1)
        + offset;
    let year = total_months.div_euclid(12);
    let month = (total_months.rem_euclid(12) + 1) as u32;
    let day = repayment_day.min(days_in_month(year as i32, month));
    NaiveDate::from_ymd_opt(year as i32, month, day).unwrap_or(first_repayment_date)
}
