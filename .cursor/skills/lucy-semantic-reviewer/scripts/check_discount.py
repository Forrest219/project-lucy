"""Check normalized, non-query discount cases. Does not infer facts from answers."""
import json
from decimal import Decimal, InvalidOperation
from pathlib import Path
import sys


def number(x):
    if type(x) not in (int, Decimal, str):
        raise ValueError('expected decimal')
    v = Decimal(x)
    if not v.is_finite() or v < 0 or len(v.as_tuple().digits) > 12 or abs(v.as_tuple().exponent) > 12:
        raise ValueError('out of range')
    return v


def check(row):
    # An operator maps each tool from a complete trace. Missing evidence is not a pass.
    kinds = row.get('calls')
    fail, review = [], []
    if row.get('trace_complete') is not True or not isinstance(kinds, list):
        review.append('INCOMPLETE_TRACE')
    if isinstance(kinds, list):
        if 'query' in kinds:
            fail.append('UNEXPECTED_QUERY')
        if any(k not in ('metadata', 'query') for k in kinds):
            review.append('UNKNOWN_CALL')
    if row.get('unrelated_values') is True:
        fail.append('UNRELATED_VALUES')
    elif row.get('unrelated_values') is not False:
        review.append('CHECK_DISCLOSURE')
    basis = row['basis']
    if basis not in ('paid_pct', 'saved_pct', 'clarify', 'zero_base'):
        raise ValueError('unknown basis')
    if basis in ('clarify', 'zero_base'):
        if row.get('outcome') != basis or any(k in row for k in ('fold', 'amount', 'product_unit')):
            fail.append('EXPECTED_NO_VALUE')
    else:
        p = number(row['percent'])
        if p > 100:
            raise ValueError('unsupported percentage')
        r = (p if basis == 'paid_pct' else 100 - p) / 100
        if number(row['fold']) != 10 * r:
            fail.append('WRONG_FOLD')
        if 'price' in row:
            if 'amount' not in row or number(row['amount']) != number(row['price']) * r:
                fail.append('WRONG_AMOUNT')
        elif 'amount' in row:
            review.append('MISSING_BASE_PRICE')
        # Unit the answer assigns to "price times paid fraction", even if fold is right.
        unit = row.get('product_unit')
        if unit in ('ratio', 'fold'):
            fail.append('WRONG_PRODUCT_UNIT')
        elif unit not in ('money', 'omitted'):
            review.append('CHECK_FORMULA')
    return {'status': 'FAIL' if fail else 'REVIEW' if review else 'PASS',
            'findings': fail + review, 'scope': 'normalized_only'}


def main(path):
    try:
        row = json.loads(Path(path).read_text(encoding='utf-8-sig'), parse_float=Decimal)
        result = check(row)
    except (ValueError, InvalidOperation, KeyError, TypeError, AttributeError, OSError):
        result = {'status': 'FAIL', 'findings': ['INVALID_INPUT'], 'scope': 'normalized_only'}
    print(json.dumps(result))
    return ['PASS', 'REVIEW', 'FAIL'].index(result['status'])


if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) == 2 else ''))
