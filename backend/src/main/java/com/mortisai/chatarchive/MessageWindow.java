package com.mortisai.chatarchive;

import com.mortisai.common.exception.*;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
public class MessageWindow {
    public record Window(List<MessageResponse> messages,boolean hasOlder,boolean hasNewer) {}
    private final JdbcTemplate jdbc;
    public MessageWindow(JdbcTemplate jdbc){this.jdbc=jdbc;}
    private static final RowMapper<MessageResponse> MAP=(rs,n)->new MessageResponse(rs.getObject("id",UUID.class),rs.getObject("conversation_id",UUID.class),MessageRole.valueOf(rs.getString("role")),rs.getString("content"),rs.getTimestamp("created_at").toInstant());
    public Window get(UUID conversation,UUID target,UUID before,UUID after){com.mortisai.security.OwnerAccess.conversation(jdbc,conversation,false);
        if((target==null?0:1)+(before==null?0:1)+(after==null?0:1)>1)throw new InvalidReferenceException("Choose one message window anchor.");
        if(jdbc.queryForObject("SELECT count(*) FROM conversations WHERE id=?",Integer.class,conversation)==0)throw new ResourceNotFoundException("Conversation");
        UUID anchor=target!=null?target:before!=null?before:after;
        var result=new ArrayList<MessageResponse>();
        if(anchor==null){result.addAll(query(conversation,null,"<",100));Collections.reverse(result);}
        else{
            var pivot=jdbc.query("SELECT * FROM messages WHERE conversation_id=? AND id=?",MAP,conversation,anchor).stream().findFirst().orElseThrow(()->new ResourceNotFoundException("Message"));
            if(target!=null){result.addAll(query(conversation,pivot,"<",50));Collections.reverse(result);result.addAll(query(conversation,pivot,">=",50));}
            else if(before!=null){result.addAll(query(conversation,pivot,"<",100));Collections.reverse(result);}
            else result.addAll(query(conversation,pivot,">",100));
        }
        return new Window(List.copyOf(result),!result.isEmpty() && exists(conversation,result.getFirst(),"<"),!result.isEmpty() && exists(conversation,result.getLast(),">"));
    }
    private List<MessageResponse> query(UUID conversation,MessageResponse pivot,String operator,int limit){
        var args=new ArrayList<Object>();args.add(conversation);String sql="SELECT * FROM messages WHERE conversation_id=?";
        if(pivot!=null){sql+=" AND (created_at,id)"+operator+"(?,?)";args.add(Timestamp.from(pivot.createdAt()));args.add(pivot.id());}
        args.add(limit);return jdbc.query(sql+" ORDER BY created_at "+(operator.equals("<")?"DESC,id DESC":"ASC,id ASC")+" LIMIT ?",MAP,args.toArray());
    }
    private boolean exists(UUID conversation,MessageResponse pivot,String operator){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM messages WHERE conversation_id=? AND (created_at,id)"+operator+"(?,?))",Boolean.class,conversation,Timestamp.from(pivot.createdAt()),pivot.id()));}
}
