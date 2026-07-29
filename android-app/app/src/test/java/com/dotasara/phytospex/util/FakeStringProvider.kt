package com.dotasara.phytospex.util

/**
 * Test double for [StringProvider]. Instead of resolving real resources (which
 * would need Robolectric), it returns a deterministic token that encodes the
 * resource id and its args — so tests can assert *which* string was chosen and
 * with what arguments, without asserting on translatable prose.
 *
 * Token format: `#<id>#` with no args, or `#<id>#(a,b)` with args.
 * Use [token] to build the expected value.
 */
class FakeStringProvider : StringProvider {
    override fun get(id: Int, vararg args: Any): String = token(id, *args)

    companion object {
        fun token(id: Int, vararg args: Any): String =
            "#$id#" + if (args.isEmpty()) "" else "(" + args.joinToString(",") + ")"
    }
}
