import com.mortisai.installation.InstallationPasswords;
import com.mortisai.installation.InstallationService;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Explicitly opted-in test fixture, following SecurityIT; never packaged in production. */
public final class FixtureUsers {
    public static void main(String[] args) {
        try {
            String run = System.getenv("MORTIS_FULLSTACK_RUN_ID");
            String url = System.getenv("SPRING_DATASOURCE_URL");
            String host = "1".equals(System.getenv("MORTIS_HTTPS_DISPOSABLE")) ? "postgres:5432" : "127\\.0\\.0\\.1:[0-9]+";
            if (!"jdbc".equals(System.getenv("MORTIS_FULLSTACK_FIXTURE_USERS")) || run == null || !run.matches("[a-f0-9]{32}") || url == null || !url.matches("jdbc:postgresql://" + host + "/mortis_fullstack_" + run)) throw new IllegalStateException();
            var source = new DriverManagerDataSource(url, System.getenv("SPRING_DATASOURCE_USERNAME"), System.getenv("SPRING_DATASOURCE_PASSWORD"));
            var jdbc = new JdbcTemplate(source);
            String marker = jdbc.queryForObject("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()", String.class);
            if (!marker.equals("mortis-fullstack:" + run) || !jdbc.queryForObject("SELECT current_database()", String.class).equals("mortis_fullstack_" + run) || !jdbc.queryForObject("SHOW server_version_num", String.class).startsWith("17")) throw new IllegalStateException();
            new InstallationService(source).validate(true);
            if (jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class) != 1L) throw new IllegalStateException();
            var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
            String email;
            while ((email = reader.readLine()) != null) {
                String name = reader.readLine();
                char[] password = reader.readLine().toCharArray();
                try {
                    if (!email.matches("fullstack-(b|[ab]-[0-9]+)@example\\.test") || name == null || password.length < 15 || password.length > 1024) throw new IllegalStateException();
                    jdbc.update("INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) VALUES (?,?,?,?,?,?,'ACTIVE')", UUID.randomUUID(), email, email, InstallationPasswords.encoder().encode(new String(password)), name, email.startsWith("fullstack-a-") ? "ADMIN" : "MEMBER");
                } finally { Arrays.fill(password, '\0'); }
            }
            String pilot = System.getenv("MORTIS_FULLSTACK_PILOT_CHARACTER");
            if (pilot != null) {
                UUID id = UUID.fromString(pilot);
                if (!id.toString().replace("-", "").equals(run)) throw new IllegalStateException();
                jdbc.update("INSERT INTO characters(id,owner_id,name,description,personality,system_prompt,created_at,updated_at) SELECT ?,initial_admin_id,'Practice companion','','Enjoys patient guitar practice','Speak thoughtfully',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM installation_state WHERE singleton",id);
            }
            new InstallationService(source).validate(true);
            System.out.println("Disposable fixture identity prepared.");
        } catch (Exception ignored) {
            System.err.println("Disposable fixture identity setup failed; no success is implied.");
            System.exit(1);
        }
    }
}
