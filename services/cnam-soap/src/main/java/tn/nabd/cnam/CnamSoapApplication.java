package tn.nabd.cnam;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Nabd S1 — simulated legacy CNAM insurance system and certified patient record (DPI), exposed over SOAP.
 */
@SpringBootApplication
public class CnamSoapApplication {

    public static void main(String[] args) {
        SpringApplication.run(CnamSoapApplication.class, args);
    }
}
