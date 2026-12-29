"""Alert e-mails: one conversation per user and day, and the failed-signal message."""

import asyncio
from datetime import date, datetime

import pytest

from app.core.market_hours import TR_TZ
from app.services import notification_service as ns
from app.services.alert_dispatcher import failure_message, format_tl, turnover_note


class FakeEmail:
    sender_domain = "example.com"

    def __init__(self, accept: bool = True):
        self.accept = accept
        self.sent: list[dict] = []

    async def send_alert_email(self, **kw) -> bool:
        self.sent.append(kw)
        return self.accept


@pytest.fixture
def mail(monkeypatch):
    store: dict = {}

    async def get_json(key):
        return store.get(key)

    async def set_json(key, value, expiration=None):
        store[key] = value

    monkeypatch.setattr(ns.CacheService, "get_json", staticmethod(get_json))
    monkeypatch.setattr(ns.CacheService, "set_json", staticmethod(set_json))
    monkeypatch.setattr(ns, "_LOCAL_THREADS", {})
    day = {"now": datetime(2026, 12, 23, 11, 0, tzinfo=TR_TZ)}
    monkeypatch.setattr(ns, "now_tr", lambda: day["now"])

    def send(service, to="can@example.com", symbol="LIDER"):
        asyncio.run(service._send_email(to, symbol, "mesaj", "4h", f"{symbol} · ana filtre geçti"))

    return store, day, send


def test_alerts_of_one_day_form_one_conversation(mail):
    store, day, send = mail
    email = FakeEmail()
    service = ns.NotificationService(db=None, email_service=email)
    send(service, symbol="LIDER")
    send(service, symbol="GATEG")
    send(service, to="ahmet@example.com", symbol="GATEG")

    first, second, other = email.sent
    assert first["subject"] == second["subject"] == ns.daily_thread_subject(date(2026, 12, 23))
    assert first["subject"].endswith("sinyalleri · 23 Aralık 2026")
    assert first["in_reply_to"] is None  # starts the conversation
    assert second["in_reply_to"] == first["message_id"] != second["message_id"]
    assert other["in_reply_to"] is None  # every address has its own conversation
    assert "GATEG · ana filtre geçti" in second["text"]

    day["now"] = datetime(2026, 12, 24, 10, 5, tzinfo=TR_TZ)
    send(service, symbol="KGYO")
    assert email.sent[-1]["in_reply_to"] is None and "24 Aralık" in email.sent[-1]["subject"]


def test_a_rejected_first_message_does_not_become_the_root(mail):
    store, day, send = mail
    service = ns.NotificationService(db=None, email_service=FakeEmail(accept=False))
    send(service)
    assert store == {} and ns._LOCAL_THREADS == {}


def test_failure_message_names_the_reason():
    item = {"symbol": "GATEG", "current_price": 69.1,
            "primary_confirm": {"fail_reason": "price", "fail_drop": 13.63, "rsi_price": 80.0}}
    text = failure_message(item)
    assert "%13,63 altına indi" in text and "₺80,00" in text and "₺69,10" in text
    item["primary_confirm"] = {"fail_reason": "rsi", "fail_rsi": 21.81, "fail_line": 30.17}
    assert "RSI (21,81) trend çizgisinin (30,17) altına döndü" in failure_message(item)


def test_turnover_is_shown_in_turkish_units():
    assert format_tl(45_300_000) == "₺45,3 mn" and format_tl(1_240_000_000) == "₺1,2 mr" and format_tl(None) is None
    assert turnover_note({"turnover_today": 45_300_000, "turnover_avg": 60_100_000}) == \
        ". Günlük işlem hacmi ₺45,3 mn (3 aylık ort. ₺60,1 mn)"
    assert turnover_note({}) == ""


def test_alert_emails_carry_value_boxes():
    from app.services.alert_dispatcher import failure_facts, pass_facts, tl_price
    from app.services.notification_service import email_card_html

    assert tl_price(1309.5) == "₺1.309,50" and tl_price(4.54) == "₺4,54"
    passed = {"current_price": 4.79, "turnover_today": 33_209_743, "price_time": 1798541700,  # 29.12 13:55
              "primary_confirm": {"rsi_price": 4.54, "signal_at": 1798527308, "confirm_close": 4.56,  # 09:55:08
                                  "confirm_bar": "2026-12-23T14:35:00+03:00", "timeframe": "5m"}}
    facts = pass_facts(passed)
    assert [(label.split(" · ")[0], value, tone) for label, value, tone in facts] == [
        ("Sinyal", "₺4,54", "signal"), ("Teyit mumu", "₺4,56", "good"), ("Bildirim anı", "₺4,79", "plain")]
    assert facts[1][0] == "Teyit mumu · 14:35–14:40"
    assert facts[0][0].endswith("09:55") and facts[2][0].endswith("13:55")
    failed = {"current_price": 69.10, "primary_confirm": {"rsi_price": 80.0}}
    assert failure_facts(failed)[2] == ("Değişim", "−%13,63", "bad")
    card = email_card_html("BIST Tracker", "4S · sinyal bozuldu", "failed", "GATEG · sinyal bozuldu",
                           "<b>x</b>", failure_facts(failed), "http://x/detay/GATEG", "uyarı")
    assert "₺69,10" in card and "&lt;b&gt;x&lt;/b&gt;" in card and "4S · sinyal bozuldu" in card
