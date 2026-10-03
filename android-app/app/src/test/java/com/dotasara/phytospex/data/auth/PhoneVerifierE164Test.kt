package com.dotasara.phytospex.data.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Tests for the one piece of PhoneVerifier that is pure logic — and the piece
 * that decides which handset an OTP is sent to.
 *
 * Two things ride on this. A number normalised inconsistently creates two
 * accounts for one farmer, because the portal stores exactly what Firebase
 * returns and matches on it exactly. And a number normalised WRONGLY sends a
 * verification code to a stranger, who can then take the account.
 *
 * So the refusals matter as much as the conversions: when the input is not
 * clearly one number, the answer is null, never a guess.
 */
class PhoneVerifierE164Test {

    private fun e164(s: String) = PhoneVerifier.toE164(s)

    @Test
    fun `a plain ten digit mobile gets the India country code`() {
        assertEquals("+919876543210", e164("9876543210"))
    }

    @Test
    fun `spaces and punctuation are ignored, because people type them`() {
        assertEquals("+919876543210", e164("98765 43210"))
        assertEquals("+919876543210", e164("98765-43210"))
        assertEquals("+919876543210", e164(" 9876543210 "))
    }

    @Test
    fun `a leading zero is the trunk prefix, not part of the number`() {
        assertEquals("+919876543210", e164("09876543210"))
    }

    @Test
    fun `91 without a plus is still India`() {
        assertEquals("+919876543210", e164("919876543210"))
    }

    @Test
    fun `an already-E164 number is left alone`() {
        assertEquals("+919876543210", e164("+91 98765 43210"))
    }

    @Test
    fun `a non-Indian E164 number is accepted as given`() {
        // Not everyone buying this is in India, and the default country must not
        // overwrite a country code the user actually typed.
        assertEquals("+14155552671", e164("+1 415 555 2671"))
    }

    @Test
    fun `an Indian mobile cannot start below 6`() {
        // 2xxx and 5xxx are landline and reserved ranges. Prefixing +91 onto one
        // produces a number that is well-formed and belongs to nobody, so the
        // OTP silently never arrives.
        assertNull(e164("5876543210"))
        assertNull(e164("2345678901"))
    }

    @Test
    fun `too short and too long are refused rather than padded`() {
        assertNull(e164("98765"))
        assertNull(e164("98765432101234567"))
    }

    @Test
    fun `empty and junk are refused`() {
        assertNull(e164(""))
        assertNull(e164("   "))
        assertNull(e164("not a phone"))
    }

    @Test
    fun `a bare plus is not a number`() {
        assertNull(e164("+"))
    }
}
