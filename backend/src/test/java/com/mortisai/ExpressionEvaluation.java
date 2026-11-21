package com.mortisai;

import com.mortisai.generation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;
import tools.jackson.databind.json.JsonMapper;

/** Test-only runner: no Spring context, database, application endpoints, or workers. */
final class ExpressionEvaluation {
    private ExpressionEvaluation() {}
    static final JsonMapper JSON = JsonMapper.builder().build();
    static final BigDecimal MAX_BUDGET = new BigDecimal("1.00");

    static String revision() throws Exception {
        var process = new ProcessBuilder("git","rev-parse","HEAD").start();
        String value = new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).strip();
        if (process.waitFor()!=0 || !value.matches("[0-9a-f]{40}")) throw new IllegalStateException("Git revision unavailable");
        return value;
    }

    static void run(Path directory, LlmProvider adapter, boolean live, BigDecimal budget, BigDecimal reserve) throws Exception {
        var cases = ExpressionEvaluationCases.cases();
        directory = directory.toAbsolutePath().normalize();
        // Exclusive directory identity prevents reuse of one approval after failure/restart.
        Files.createDirectory(directory, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
        write(directory.resolve("manifest.json"), Map.of(
                "mode",live?"live":"mock","provider",live?"xai":"fake","model","grok-4.7",
                "maxRequests",6,"maxOutputTokens",1024,"budgetUsd",budget,"reserveUsd",reserve,
                "revision",revision(),"planSha256",ExpressionEvaluationCases.planHash(),
                "fixture",ExpressionEvaluationCases.fixture()));
        var gate = new DialogueEvaluationRun.Gate();
        gate.begin(new DialogueEvaluationRun(live?"xai":"fake","grok-4.7",adapter,directory,6,budget,reserve));
        for (var item : cases) {
            Path request = directory.resolve(item.id()+".request.json");
            gate.arm(context -> {
                if (!context.equals(item.context())) throw new IllegalStateException("Case context changed");
                write(request, Map.of("id",item.id(),"guidance",item.guidance(),"style",item.style(),
                        "context",context,"planSha256",ExpressionEvaluationCases.planHash(),"reservedUsd",reserve));
            });
            var text = new StringBuilder();
            try {
                String result = gate.generate(item.context(),new Cancellation(),text::append);
                if (!result.equals(text.toString())) throw new IllegalStateException("Stream/final text mismatch");
                // Usage is unavailable through the production adapter. Never fabricate measured costs.
                var record = new LinkedHashMap<String,Object>();
                record.put("id",item.id());record.put("mode",live?"live":"mock");
                record.put("raw",result);record.put("usage",null);record.put("humanScores",null);
                write(directory.resolve(item.id()+".json"),record);
            } catch (RuntimeException error) {
                write(directory.resolve(item.id()+".failed.json"),Map.of("id",item.id(),
                        "attemptConsumed",true,"category",error.getClass().getSimpleName()));
                throw error; // Stop the entire run; no retry or repair, even after ambiguous failure.
            }
        }
        if (gate.attempts()!=6) throw new IllegalStateException("Expected exactly six dispatches");
        System.out.println("Expression evaluation records: "+directory);
    }

    static void write(Path path, Object value) {
        try {
            Files.writeString(path,JSON.writerWithDefaultPrettyPrinter().writeValueAsString(value)+"\n",
                    StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
        } catch (java.io.IOException e) { throw new IllegalStateException("Cannot write exclusive evaluation record"); }
    }

    record Approval(Path directory, BigDecimal budget, BigDecimal reserve) {}
    static Approval approval(Path path) throws Exception {
        var approval=JSON.readTree(Files.readString(path));
        if (!approval.path("approved").asBoolean() || !approval.path("provider").asText().equals("xai")
                || !approval.path("model").asText().equals("grok-4.7") || approval.path("maxRequests").asInt()!=6)
            throw new IllegalArgumentException("Explicit xAI/grok-4.7/six-call approval required");
        if (!approval.path("allInBoundVerified").asBoolean() || approval.path("boundEvidence").asText().isBlank())
            throw new IllegalArgumentException("Verified all-in reservation including billable reasoning required");
        BigDecimal budget=new BigDecimal(approval.path("budgetUsd").asText());
        BigDecimal reserve=new BigDecimal(approval.path("reserveUsd").asText());
        if (budget.signum()<=0 || budget.compareTo(MAX_BUDGET)>0 || reserve.signum()<=0
                || reserve.multiply(BigDecimal.valueOf(6)).compareTo(budget)>0)
            throw new IllegalArgumentException("Reservation exceeds approved budget (maximum USD 1.00)");
        if (!approval.path("planSha256").asText().equals(ExpressionEvaluationCases.planHash())
                || !approval.path("revision").asText().equals(revision()))
            throw new IllegalArgumentException("Approval does not match reviewed plan/revision");
        var status=new ProcessBuilder("git","status","--porcelain").start();
        if (status.getInputStream().readAllBytes().length!=0 || status.waitFor()!=0)
            throw new IllegalArgumentException("Review and commit harness before live execution");
        Path directory=Path.of(approval.path("directory").asText());
        if (!directory.isAbsolute() || Files.exists(directory) || !Files.isDirectory(directory.getParent()))
            throw new IllegalArgumentException("New absolute run directory with an existing parent required");
        return new Approval(directory,budget,reserve);
    }
}

