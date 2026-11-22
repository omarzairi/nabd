import com.google.protobuf.gradle.id
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.springframework.boot.gradle.plugin.SpringBootPlugin

plugins {
    kotlin("jvm") version "2.3.21"
    kotlin("plugin.spring") version "2.3.21"
    id("org.springframework.boot") version "4.1.3"
    id("com.google.protobuf") version "0.10.1"
}

group = "tn.nabd"
version = "1.0.0"

// Versions not managed by the Spring Boot BOM (see docs/adr-001-framework.md).
val camelVersion = "4.22.2"
val hapiFhirVersion = "8.12.1"
val grpcVersion = "1.85.1"
val protobufVersion = "4.36.2"
val protovalidateVersion = "1.3.0"
val resilience4jVersion = "2.4.0"
val nimbusJoseVersion = "10.10"
val jaxbVersion = "4.0.9"
val mockWebServerVersion = "5.5.1"

java {
    sourceCompatibility = JavaVersion.VERSION_25
    targetCompatibility = JavaVersion.VERSION_25
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_25
        freeCompilerArgs.addAll("-Xjsr305=strict")
    }
}

repositories {
    mavenCentral()
}

// Reproducible builds: every resolved version is pinned in gradle.lockfile (`gradlew dependencies --write-locks`).
dependencyLocking {
    lockAllConfigurations()
}

val xjc: Configuration = configurations.create("xjc")

dependencies {
    implementation(platform(SpringBootPlugin.BOM_COORDINATES))
    implementation(platform("org.apache.camel.springboot:camel-spring-boot-bom:$camelVersion"))
    implementation(platform("io.grpc:grpc-bom:$grpcVersion"))

    implementation("org.jetbrains.kotlin:kotlin-reflect")
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("com.google.code.gson:gson")

    // Apache Camel — reference implementation of the Enterprise Integration Patterns.
    implementation("org.apache.camel.springboot:camel-spring-boot-starter")
    implementation("org.apache.camel.springboot:camel-direct-starter")
    implementation("org.apache.camel.springboot:camel-seda-starter")

    // Canonical data model: HL7 FHIR R5 (HAPI FHIR).
    implementation("ca.uhn.hapi.fhir:hapi-fhir-base:$hapiFhirVersion")
    implementation("ca.uhn.hapi.fhir:hapi-fhir-structures-r5:$hapiFhirVersion")
    implementation("ca.uhn.hapi.fhir:hapi-fhir-validation:$hapiFhirVersion")
    implementation("ca.uhn.hapi.fhir:hapi-fhir-validation-resources-r5:$hapiFhirVersion")
    implementation("ca.uhn.hapi.fhir:hapi-fhir-caching-caffeine:$hapiFhirVersion")

    // Inbound gRPC (nabd.coverage.v1.CoverageService).
    implementation("io.grpc:grpc-netty-shaded")
    implementation("io.grpc:grpc-protobuf")
    implementation("io.grpc:grpc-stub")
    implementation("io.grpc:grpc-services")
    implementation("com.google.protobuf:protobuf-java:$protobufVersion")
    implementation("com.google.protobuf:protobuf-java-util:$protobufVersion")
    implementation("build.buf:protovalidate:$protovalidateVersion")

    // Outbound SOAP (JAXB classes generated from contracts/wsdl/cnam.xsd) and resilience.
    implementation("jakarta.xml.bind:jakarta.xml.bind-api")
    runtimeOnly("org.glassfish.jaxb:jaxb-runtime")
    implementation("io.github.resilience4j:resilience4j-circuitbreaker:$resilience4jVersion")
    implementation("io.github.resilience4j:resilience4j-retry:$resilience4jVersion")

    // JWT validation (Keycloak) and seed data.
    implementation("com.nimbusds:nimbus-jose-jwt:$nimbusJoseVersion")
    implementation("org.yaml:snakeyaml")

    xjc("org.glassfish.jaxb:jaxb-xjc:$jaxbVersion")
    xjc("org.glassfish.jaxb:jaxb-runtime:$jaxbVersion")

    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testImplementation("io.grpc:grpc-inprocess")
    testImplementation("io.grpc:grpc-testing")
    testImplementation("com.squareup.okhttp3:mockwebserver3:$mockWebServerVersion")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

// ---------------------------------------------------------------------------------------------------------------------
// Contract-first code generation. Nothing generated is committed.
// ---------------------------------------------------------------------------------------------------------------------
val contractsDir = layout.projectDirectory.dir("../../contracts")

// JAXB classes for the legacy CNAM vocabulary (package tn.nabd.cnam.v1), confined to the anti-corruption layer.
val generateJaxb = tasks.register<JavaExec>("generateJaxb") {
    group = "build"
    description = "Generates the JAXB classes from contracts/wsdl/cnam.xsd."
    val schema = contractsDir.file("wsdl/cnam.xsd")
    val bindings = layout.projectDirectory.file("src/main/xjb/cnam-bindings.xjb")
    val outputDir = layout.buildDirectory.dir("generated/sources/xjc/main/java")
    inputs.file(schema)
    inputs.file(bindings)
    outputs.dir(outputDir)
    classpath = xjc
    mainClass = "com.sun.tools.xjc.XJCFacade"
    args(
        "-d", outputDir.get().asFile.absolutePath,
        "-p", "tn.nabd.cnam.v1",
        "-b", bindings.asFile.absolutePath,
        "-extension", "-no-header", "-encoding", "UTF-8", "-quiet",
        schema.asFile.absolutePath,
    )
    doFirst {
        outputDir.get().asFile.deleteRecursively()
        outputDir.get().asFile.mkdirs()
    }
}

// Only the coverage API is compiled here; the other packages of the Buf module belong to other services.
val syncCoverageProto = tasks.register<Sync>("syncCoverageProto") {
    from(contractsDir.dir("proto")) { include("nabd/coverage/v1/**") }
    into(layout.buildDirectory.dir("contracts/proto"))
}

sourceSets {
    main {
        java.srcDir(generateJaxb)
        proto { srcDir(syncCoverageProto) }
    }
}

protobuf {
    protoc { artifact = "com.google.protobuf:protoc:$protobufVersion" }
    plugins {
        id("grpc") { artifact = "io.grpc:protoc-gen-grpc-java:$grpcVersion" }
    }
    generateProtoTasks {
        all().configureEach { plugins.maybeCreate("grpc") }
    }
}

// The CNAM schema is packaged with the service: every SOAP message is validated against the contract.
tasks.processResources {
    from(contractsDir.file("wsdl/cnam.xsd")) { into("contracts") }
}

tasks.withType<Test>().configureEach {
    // Local default run: unit and in-process tests only. Container-phase tests are tagged "integration".
    useJUnitPlatform {
        if (!project.hasProperty("integration")) excludeTags("integration")
    }
    systemProperty("nabd.contracts.dir", contractsDir.asFile.absolutePath)
    maxHeapSize = "1280m"
    testLogging { events("failed", "skipped") }
}

tasks.bootJar {
    archiveFileName = "integration-hub.jar"
}

tasks.jar {
    enabled = false
}
