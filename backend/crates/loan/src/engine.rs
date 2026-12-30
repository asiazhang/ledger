use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
#[cfg(feature = "openapi")]
use utoipa::ToSchema;

use crate::calendar::due_date_for_offset;
use crate::model::RepaymentMethod;

pub const MAX_PERIODS: i64 = 12_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    NonPositivePrincipal,
    InvalidStartPeriod(i64),
    InvalidPeriods,
    InvalidRepaymentDay(u32),
    InvalidRate(i64),
    InvalidRateSegmentPeriod(i64),
    EmptyRateSegments,
    RateSegmentNotCoveringStart,
    InvalidFixedPayment(i64),
    FixedPaymentRequired,
    FixedPaymentRequiresEqualPayment,
    FixedPaymentNeverAmortizes,
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EngineError::NonPositivePrincipal => write!(f, "起算本金必须大于 0"),
            EngineError::InvalidStartPeriod(p) => write!(f, "起始期号非法: {p}"),
            EngineError::InvalidPeriods => write!(f, "剩余期数非法"),
            EngineError::InvalidRepaymentDay(d) => write!(f, "还款日非法: {d}（合法范围 1..=31）"),
            EngineError::InvalidRate(bps) => write!(f, "年利率非法: {bps}"),
            EngineError::InvalidRateSegmentPeriod(p) => write!(f, "利率段生效期号非法: {p}"),
            EngineError::EmptyRateSegments => write!(f, "利率序列不能为空"),
            EngineError::RateSegmentNotCoveringStart => {
                write!(f, "利率序列未覆盖起始期号")
            }
            EngineError::InvalidFixedPayment(p) => write!(f, "固定月供非法: {p}"),
            EngineError::FixedPaymentRequired => write!(f, "该计算要求固定月供入参"),
            EngineError::FixedPaymentRequiresEqualPayment => {
                write!(f, "固定月供仅适用于等额本息")
            }
            EngineError::FixedPaymentNeverAmortizes => {
                write!(f, "固定月供不覆盖利息，无法摊还本金")
            }
        }
    }
}

impl std::error::Error for EngineError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub struct RateSegment {
    pub effective_from_period: i64,
    pub annual_rate_bps: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(ToSchema))]
pub enum ScheduleTerm {
    Periods(i64),
    FixedPayment(i64),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScheduleInput {
    pub method: RepaymentMethod,
    pub start_principal_cents: i64,
    pub start_period_number: i64,
    pub term: ScheduleTerm,
    pub rate_segments: Vec<RateSegment>,
    pub first_repayment_date: NaiveDate,
    pub repayment_day: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlannedOccurrence {
    pub period_number: i64,
    pub due_date: NaiveDate,
    pub planned_payment_cents: i64,
    pub planned_principal_cents: i64,
    pub planned_interest_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShortenTermOutcome {
    Shortened(Vec<PlannedOccurrence>),
    NotShortened {
        required_periods: i64,
        remaining_periods: i64,
    },
}

fn round_div_half_up(num: i128, den: i128) -> i128 {
    (2 * num + den) / (2 * den)
}

fn monthly_interest_cents(balance_cents: i64, annual_rate_bps: i64) -> i64 {
    round_div_half_up(balance_cents as i128 * annual_rate_bps as i128, 120_000) as i64
}

fn annuity_payment_cents(balance_cents: i64, annual_rate_bps: i64, periods: i64) -> i64 {
    if annual_rate_bps == 0 {
        return round_div_half_up(balance_cents as i128, periods as i128) as i64;
    }
    let monthly = annual_rate_bps as f64 / 120_000.0;
    let raw = balance_cents as f64 * monthly / (1.0 - (1.0 + monthly).powf(-(periods as f64)));
    (raw + 0.5).floor() as i64
}

fn rate_at(segments: &[RateSegment], period_number: i64) -> i64 {
    let mut current = 0;
    for segment in segments {
        if segment.effective_from_period <= period_number {
            current = segment.annual_rate_bps;
        }
    }
    current
}

fn rate_changes_at(segments: &[RateSegment], period_number: i64) -> bool {
    segments
        .iter()
        .any(|s| s.effective_from_period == period_number)
}

fn validate(input: &ScheduleInput) -> Result<Vec<RateSegment>, EngineError> {
    if input.start_principal_cents <= 0 {
        return Err(EngineError::NonPositivePrincipal);
    }
    if input.start_period_number < 1 {
        return Err(EngineError::InvalidStartPeriod(input.start_period_number));
    }
    if !(1..=31).contains(&input.repayment_day) {
        return Err(EngineError::InvalidRepaymentDay(input.repayment_day));
    }
    if input.rate_segments.is_empty() {
        return Err(EngineError::EmptyRateSegments);
    }
    for segment in &input.rate_segments {
        if segment.effective_from_period < 1 {
            return Err(EngineError::InvalidRateSegmentPeriod(
                segment.effective_from_period,
            ));
        }
        if segment.annual_rate_bps < 0 {
            return Err(EngineError::InvalidRate(segment.annual_rate_bps));
        }
    }
    let mut segments = input.rate_segments.clone();
    segments.sort_by_key(|s| s.effective_from_period);
    if !segments
        .iter()
        .any(|s| s.effective_from_period <= input.start_period_number)
    {
        return Err(EngineError::RateSegmentNotCoveringStart);
    }
    match input.term {
        ScheduleTerm::Periods(n) => {
            if !(1..=MAX_PERIODS).contains(&n) {
                return Err(EngineError::InvalidPeriods);
            }
        }
        ScheduleTerm::FixedPayment(payment) => {
            if payment <= 0 {
                return Err(EngineError::InvalidFixedPayment(payment));
            }
            if input.method != RepaymentMethod::EqualPayment {
                return Err(EngineError::FixedPaymentRequiresEqualPayment);
            }
        }
    }
    Ok(segments)
}

fn row(input: &ScheduleInput, offset: i64, principal: i64, interest: i64) -> PlannedOccurrence {
    PlannedOccurrence {
        period_number: input.start_period_number + offset,
        due_date: due_date_for_offset(input.first_repayment_date, input.repayment_day, offset),
        planned_payment_cents: principal + interest,
        planned_principal_cents: principal,
        planned_interest_cents: interest,
    }
}

fn build_for_periods(
    input: &ScheduleInput,
    segments: &[RateSegment],
    periods: i64,
) -> Vec<PlannedOccurrence> {
    let base_principal =
        round_div_half_up(input.start_principal_cents as i128, periods as i128) as i64;
    let mut balance = input.start_principal_cents;
    let mut current_payment: i64 = 0;
    let mut rows = Vec::with_capacity(periods as usize);
    for offset in 0..periods {
        let period_number = input.start_period_number + offset;
        let bps = rate_at(segments, period_number);
        let interest = monthly_interest_cents(balance, bps);
        let is_last = offset == periods - 1;
        let principal = match input.method {
            RepaymentMethod::EqualPayment => {
                if offset == 0 || rate_changes_at(segments, period_number) {
                    current_payment = annuity_payment_cents(balance, bps, periods - offset);
                }
                if is_last {
                    balance
                } else {
                    (current_payment - interest).clamp(0, balance)
                }
            }
            RepaymentMethod::EqualPrincipal => {
                if is_last {
                    balance
                } else {
                    base_principal.min(balance)
                }
            }
            RepaymentMethod::InterestOnly => {
                if is_last {
                    balance
                } else {
                    0
                }
            }
        };
        rows.push(row(input, offset, principal, interest));
        balance -= principal;
    }
    rows
}

fn build_for_fixed_payment(
    input: &ScheduleInput,
    segments: &[RateSegment],
    fixed_payment: i64,
) -> Option<Vec<PlannedOccurrence>> {
    let mut balance = input.start_principal_cents;
    let mut rows = Vec::new();
    let mut offset: i64 = 0;
    while offset < MAX_PERIODS {
        let period_number = input.start_period_number + offset;
        let bps = rate_at(segments, period_number);
        let interest = monthly_interest_cents(balance, bps);
        let mut principal = fixed_payment - interest;
        if principal <= 0 {
            rows.push(row(input, offset, 0, interest));
            offset += 1;
            continue;
        }
        if principal >= balance {
            principal = balance;
            rows.push(row(input, offset, principal, interest));
            return Some(rows);
        }
        rows.push(row(input, offset, principal, interest));
        balance -= principal;
        offset += 1;
    }
    None
}

pub fn build_schedule(input: &ScheduleInput) -> Result<Vec<PlannedOccurrence>, EngineError> {
    let segments = validate(input)?;
    match input.term {
        ScheduleTerm::Periods(periods) => Ok(build_for_periods(input, &segments, periods)),
        ScheduleTerm::FixedPayment(payment) => build_for_fixed_payment(input, &segments, payment)
            .ok_or(EngineError::FixedPaymentNeverAmortizes),
    }
}

pub fn shorten_term(
    input: &ScheduleInput,
    remaining_periods: i64,
) -> Result<ShortenTermOutcome, EngineError> {
    let segments = validate(input)?;
    if !(1..=MAX_PERIODS).contains(&remaining_periods) {
        return Err(EngineError::InvalidPeriods);
    }
    let ScheduleTerm::FixedPayment(payment) = input.term else {
        return Err(EngineError::FixedPaymentRequired);
    };
    match build_for_fixed_payment(input, &segments, payment) {
        None => Ok(ShortenTermOutcome::NotShortened {
            required_periods: i64::MAX,
            remaining_periods,
        }),
        Some(rows) => {
            let required = rows.len() as i64;
            if required >= remaining_periods {
                Ok(ShortenTermOutcome::NotShortened {
                    required_periods: required,
                    remaining_periods,
                })
            } else {
                Ok(ShortenTermOutcome::Shortened(rows))
            }
        }
    }
}
