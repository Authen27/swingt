"""Execution layer. Paper mode by default. Live mode places CNC limit buys and broker-side GTT OCO exits.

Why GTT: once the GTT (stop + target) sits on Zerodha's servers, exits fire without your bot
being online. That removes the need for an always-on intraday poller for a swing system.

SEBI retail-algo framework (fully in force from 1 Apr 2026): API orders are accepted only from a
static IP you have whitelisted with the broker, and the session needs a daily 2FA login.
Stay under the order-rate threshold (≈10 orders/sec) and you need no separate algo registration —
confirm the current threshold with your broker before going live.
"""
import uuid


class PaperBroker:
    mode = "paper"

    def __init__(self):
        self.orders = []

    def buy_limit(self, symbol: str, qty: int, price: float) -> str:
        oid = f"PAPER-{uuid.uuid4().hex[:8]}"
        self.orders.append(("BUY", symbol, qty, price, oid))
        return oid

    def place_oco(self, symbol: str, qty: int, last_price: float, stop: float, target: float) -> str:
        gid = f"PGTT-{uuid.uuid4().hex[:8]}"
        self.orders.append(("OCO", symbol, qty, (stop, target), gid))
        return gid

    def modify_oco(self, gtt_id: str, symbol: str, qty: int, last_price: float, stop: float, target: float) -> str:
        self.orders.append(("MODIFY", symbol, qty, (stop, target), gtt_id))
        return gtt_id


class KiteBroker:
    mode = "live"

    def __init__(self, kite):
        self.kite = kite

    def buy_limit(self, symbol: str, qty: int, price: float) -> str:
        k = self.kite
        return k.place_order(
            variety=k.VARIETY_REGULAR, exchange=k.EXCHANGE_NSE, tradingsymbol=symbol,
            transaction_type=k.TRANSACTION_TYPE_BUY, quantity=qty, product=k.PRODUCT_CNC,
            order_type=k.ORDER_TYPE_LIMIT, price=round(price, 1), validity=k.VALIDITY_DAY,
        )

    def _legs(self, symbol, qty, stop, target):
        k = self.kite
        leg = dict(exchange=k.EXCHANGE_NSE, tradingsymbol=symbol, transaction_type=k.TRANSACTION_TYPE_SELL,
                   quantity=qty, order_type=k.ORDER_TYPE_LIMIT, product=k.PRODUCT_CNC)
        # stop leg limit set 1% below trigger so it fills on a fast drop
        return [dict(leg, price=round(stop * 0.99, 1)), dict(leg, price=round(target, 1))]

    def place_oco(self, symbol, qty, last_price, stop, target) -> str:
        k = self.kite
        r = k.place_gtt(trigger_type=k.GTT_TYPE_OCO, tradingsymbol=symbol, exchange=k.EXCHANGE_NSE,
                        trigger_values=[round(stop, 1), round(target, 1)], last_price=last_price,
                        orders=self._legs(symbol, qty, stop, target))
        return str(r["trigger_id"])

    def modify_oco(self, gtt_id, symbol, qty, last_price, stop, target) -> str:
        k = self.kite
        k.modify_gtt(trigger_id=int(gtt_id), trigger_type=k.GTT_TYPE_OCO, tradingsymbol=symbol,
                     exchange=k.EXCHANGE_NSE, trigger_values=[round(stop, 1), round(target, 1)],
                     last_price=last_price, orders=self._legs(symbol, qty, stop, target))
        return gtt_id
