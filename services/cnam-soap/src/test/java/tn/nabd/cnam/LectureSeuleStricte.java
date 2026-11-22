package tn.nabd.cnam;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.datasource.DelegatingDataSource;

/**
 * Makes H2 behave like PostgreSQL (pgjdbc {@code readOnlyMode=transaction}) for read-only transactions: while Spring
 * has marked the connection read-only, any write or {@code nextval(...)} fails with SQLState 25006
 * ({@code read_only_sql_transaction}). H2 treats {@code Connection.setReadOnly} as a mere hint.
 */
@TestConfiguration(proxyBeanMethods = false)
public class LectureSeuleStricte {

    private static final Pattern ECRITURE =
            Pattern.compile("(?is)^\\s*(insert|update|delete|merge)\\b|\\bnextval\\s*\\(");

    @Bean
    static BeanPostProcessor transactionsLectureSeuleStrictes() {
        return new BeanPostProcessor() {
            @Override
            public Object postProcessAfterInitialization(Object bean, String beanName) {
                return bean instanceof DataSource dataSource && !(bean instanceof Strict) ? new Strict(dataSource) : bean;
            }
        };
    }

    static final class Strict extends DelegatingDataSource {

        Strict(DataSource cible) {
            super(cible);
        }

        @Override
        public Connection getConnection() throws SQLException {
            return connexion(super.getConnection());
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            return connexion(super.getConnection(username, password));
        }

        private static Connection connexion(Connection cible) {
            boolean[] lectureSeule = {false};
            InvocationHandler gestion = (proxy, method, args) -> {
                switch (method.getName()) {
                    case "setReadOnly" -> lectureSeule[0] = (Boolean) args[0];
                    case "prepareStatement", "prepareCall" -> verifier(lectureSeule[0], (String) args[0]);
                    case "createStatement" -> {
                        Statement statement = (Statement) invoquer(cible, method, args);
                        return instruction(statement, lectureSeule);
                    }
                    default -> {
                    }
                }
                return invoquer(cible, method, args);
            };
            return (Connection) Proxy.newProxyInstance(LectureSeuleStricte.class.getClassLoader(),
                    new Class<?>[] {Connection.class}, gestion);
        }

        private static Statement instruction(Statement cible, boolean[] lectureSeule) {
            InvocationHandler gestion = (proxy, method, args) -> {
                if (method.getName().startsWith("execute") || method.getName().equals("addBatch")) {
                    if (args != null && args.length > 0 && args[0] instanceof String sql) {
                        verifier(lectureSeule[0], sql);
                    }
                }
                return invoquer(cible, method, args);
            };
            return (Statement) Proxy.newProxyInstance(LectureSeuleStricte.class.getClassLoader(),
                    new Class<?>[] {Statement.class}, gestion);
        }

        private static void verifier(boolean lectureSeule, String sql) throws SQLException {
            if (lectureSeule && ECRITURE.matcher(sql).find()) {
                throw new SQLException("cannot execute in a read-only transaction: " + sql.strip(), "25006");
            }
        }

        private static Object invoquer(Object cible, Method method, Object[] args) throws Throwable {
            try {
                return method.invoke(cible, args);
            } catch (InvocationTargetException e) {
                throw e.getCause();
            }
        }
    }
}
