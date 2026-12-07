"""
Fixed-point money, quantity, and tax helpers.
Rule 2: NEVER accept or emit IEEE-754 floats for monetary or inventory math.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Union

DecimalInput = Union[Decimal, int, str]

ZERO_MONEY = Decimal("0.00")
MONEY_QUANT = Decimal("0.01")
COST_QUANT = Decimal("0.0001")
QTY_QUANT = Decimal("0.0001")
RATE_QUANT = Decimal("0.001")


def _reject_float(value: object) -> None:
    if isinstance(value, float):
        raise TypeError("Floating-point values are forbidden for money and quantities; use Decimal, int, or str.")


def to_decimal(value: DecimalInput, *, quant: Decimal = MONEY_QUANT) -> Decimal:
    _reject_float(value)
    if isinstance(value, bool):
        raise TypeError("Boolean values are not valid numeric amounts.")
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid decimal amount: {value!r}") from exc
    if not dec.is_finite():
        raise ValueError("Non-finite decimal amounts (NaN/Infinity) are not allowed.")
    return dec.quantize(quant, rounding=ROUND_HALF_UP)


def to_money(value: DecimalInput) -> Decimal:
    return to_decimal(value, quant=MONEY_QUANT)


def to_cost(value: DecimalInput) -> Decimal:
    return to_decimal(value, quant=COST_QUANT)


def to_qty(value: DecimalInput) -> Decimal:
    return to_decimal(value, quant=QTY_QUANT)


def round_cash_amount(amount: DecimalInput, rounding_step: DecimalInput = "0.01") -> tuple[Decimal, Decimal]:
    """
    Round a payable cash total to `rounding_step` (e.g. 0.01 exact or 1.00 nearest shilling).
    Returns `(rounded_total, rounding_adjustment)` where `rounded_total = exact_total + rounding_adjustment`.
    """
    exact = to_money(amount)
    step = to_money(rounding_step)
    if step <= ZERO_MONEY or step == MONEY_QUANT:
        return exact, ZERO_MONEY
    units = (exact / step).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    rounded = (units * step).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
    return rounded, (rounded - exact).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class TaxBreakdown:
    net_amount: Decimal
    tax_amount: Decimal
    gross_amount: Decimal


def compute_tax_breakdown(
    amount: DecimalInput,
    rate_percent: DecimalInput,
    *,
    tax_inclusive: bool = True,
) -> TaxBreakdown:
    """
    Authoritative server-side VAT computation.
    - When `tax_inclusive=True`: `amount` is gross; `net = gross / (1 + r/100)`, `tax = gross - net`.
    - When `tax_inclusive=False`: `amount` is net; `tax = net * (r/100)`, `gross = net + tax`.
    """
    base = to_money(amount)
    rate = to_decimal(rate_percent, quant=RATE_QUANT)
    if rate <= Decimal("0.000"):
        return TaxBreakdown(net_amount=base, tax_amount=ZERO_MONEY, gross_amount=base)

    divisor = Decimal("1") + (rate / Decimal("100"))
    if tax_inclusive:
        net = (base / divisor).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
        tax = (base - net).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
        return TaxBreakdown(net_amount=net, tax_amount=tax, gross_amount=base)

    tax = (base * rate / Decimal("100")).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
    gross = (base + tax).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
    return TaxBreakdown(net_amount=base, tax_amount=tax, gross_amount=gross)
