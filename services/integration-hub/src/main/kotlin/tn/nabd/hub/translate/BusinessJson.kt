package tn.nabd.hub.translate

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParseException
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import com.google.protobuf.Descriptors.Descriptor
import com.google.protobuf.Descriptors.FieldDescriptor
import com.google.protobuf.InvalidProtocolBufferException
import com.google.protobuf.Message
import com.google.protobuf.util.JsonFormat
import tn.nabd.hub.domain.UntranslatableMessageException

/**
 * « JSON métier » of the translation lab: the JSON rendering of the Protobuf message with camelCase names, in a
 * form meant for humans and web clients — enumeration values without their Protobuf prefix
 * (`CONSULTATION` instead of `PRESTATION_TYPE_CONSULTATION`) and 64-bit amounts as JSON numbers instead of strings.
 * The canonical ProtoJSON rendering stays available as `protobuf.json`.
 */
object BusinessJson {

    private val printer = JsonFormat.printer().omittingInsignificantWhitespace()
    private val parser = JsonFormat.parser()

    /** Canonical ProtoJSON rendering. */
    fun protoJson(message: Message): String = printer.print(message)

    fun toBusinessJson(message: Message): String {
        val tree = JsonParser.parseString(protoJson(message)).asJsonObject
        return JsonText.render(rewrite(tree, message.descriptorForType, toBusiness = true))
    }

    /** Parses business JSON (or ProtoJSON: both spellings of enumerations and numbers are accepted). */
    fun <T : Message> parse(json: String, prototype: T): T {
        val tree = try {
            JsonParser.parseString(json)
        } catch (e: JsonParseException) {
            throw UntranslatableMessageException("JSON mal formé : ${e.message}", e)
        }
        if (!tree.isJsonObject) throw UntranslatableMessageException("Un objet JSON est attendu.")
        val protoJson = rewrite(tree.asJsonObject, prototype.descriptorForType, toBusiness = false)
        val builder = prototype.newBuilderForType()
        try {
            parser.merge(JsonText.render(protoJson), builder)
        } catch (e: InvalidProtocolBufferException) {
            throw UntranslatableMessageException(
                "Le JSON ne correspond pas au message ${prototype.descriptorForType.fullName} : ${e.message}", e,
            )
        }
        @Suppress("UNCHECKED_CAST")
        return builder.build() as T
    }

    private fun rewrite(node: JsonObject, descriptor: Descriptor, toBusiness: Boolean): JsonObject {
        val result = JsonObject()
        node.entrySet().forEach { (name, value) ->
            val field = descriptor.fields.firstOrNull { it.jsonName == name || it.name == name }
            result.add(name, if (field == null) value else rewrite(value, field, toBusiness))
        }
        return result
    }

    private fun rewrite(value: JsonElement, field: FieldDescriptor, toBusiness: Boolean): JsonElement = when {
        value.isJsonArray -> JsonArray().also { array -> value.asJsonArray.forEach { array.add(rewrite(it, field, toBusiness)) } }
        field.javaType == FieldDescriptor.JavaType.MESSAGE && value.isJsonObject && !isWellKnown(field.messageType) ->
            rewrite(value.asJsonObject, field.messageType, toBusiness)
        field.javaType == FieldDescriptor.JavaType.ENUM && value.isJsonPrimitive && value.asJsonPrimitive.isString -> {
            val prefix = enumPrefix(field.enumType.name)
            val text = value.asString
            JsonPrimitive(if (toBusiness) text.removePrefix(prefix) else if (text.startsWith(prefix)) text else prefix + text)
        }
        toBusiness && field.javaType == FieldDescriptor.JavaType.LONG && value.isJsonPrimitive ->
            value.asString.toLongOrNull()?.let { JsonPrimitive(it) } ?: value
        else -> value
    }

    private fun isWellKnown(descriptor: Descriptor) = descriptor.file.`package` == "google.protobuf"

    /** `PrestationType` → `PRESTATION_TYPE_`. */
    private fun enumPrefix(enumName: String): String =
        enumName.replace(Regex("([a-z0-9])([A-Z])"), "$1_$2").uppercase() + "_"
}

/** Compact JSON rendering without HTML escaping (XML payloads stay readable inside JSON strings). */
object JsonText {
    private val gson = com.google.gson.GsonBuilder().disableHtmlEscaping().create()

    fun render(element: JsonElement): String = gson.toJson(element)
}
